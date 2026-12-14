import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { availableParallelism } from 'os';
import { ImageRequestParams } from 'picsur-shared/dist/dto/api/image.dto';
import {
  FileType,
  SupportedFileTypeCategory,
} from 'picsur-shared/dist/dto/mimes.dto';
import { SysPreference } from 'picsur-shared/dist/dto/sys-preferences.enum';
import {
  AsyncFailable,
  Fail,
  FT,
  HasFailed,
} from 'picsur-shared/dist/types/failable';
import { SharpOptions } from 'sharp';
import { SysPreferenceDbService } from '../../collections/preference-db/sys-preference-db.service.js';
import { SharpWrapper } from '../../workers/sharp.wrapper.js';
import { ImageResult } from './imageresult.js';

interface InternalConvertOptions {
  lossless?: boolean;
  effort?: number;
}

export type ConvertOptions = ImageRequestParams & InternalConvertOptions;

// Every conversion spawns a worker process, limit how many run at once so
// anonymous requests for many image variants can't exhaust CPU and memory
const MaxConcurrentConversions = Math.max(
  1,
  parseInt(process.env['PICSUR_MAX_CONVERSIONS'] ?? '') ||
    availableParallelism(),
);
const MaxQueuedConversions = MaxConcurrentConversions * 8;

class ConversionLimiter {
  private running = 0;
  private readonly queue: Array<() => void> = [];

  // Returns false when the queue is full
  async acquire(): Promise<boolean> {
    if (this.running < MaxConcurrentConversions) {
      this.running++;
      return true;
    }
    if (this.queue.length >= MaxQueuedConversions) return false;
    await new Promise<void>((resolve) => this.queue.push(resolve));
    return true;
  }

  release() {
    const next = this.queue.shift();
    if (next) next();
    else this.running--;
  }
}

const conversionLimiter = new ConversionLimiter();

@Injectable()
export class ImageConverterService {
  constructor(private readonly sysPref: SysPreferenceDbService) {}

  public async convert(
    image: Buffer,
    sourceFiletype: FileType,
    targetFiletype: FileType,
    options: ConvertOptions,
  ): AsyncFailable<ImageResult> {
    if (
      sourceFiletype.identifier === targetFiletype.identifier &&
      Object.keys(options).length === 0
    ) {
      return {
        filetype: targetFiletype.identifier,
        image,
      };
    }

    if (
      targetFiletype.category === SupportedFileTypeCategory.Image ||
      targetFiletype.category === SupportedFileTypeCategory.Animation
    ) {
      if (!(await conversionLimiter.acquire())) {
        return Fail(FT.RateLimit, 'Server is busy, try again later');
      }
      try {
        return await this.convertImage(
          image,
          sourceFiletype,
          targetFiletype,
          options,
        );
      } finally {
        conversionLimiter.release();
      }
      //return this.convertAnimation(image, targetmime, options);
    } else {
      return Fail(FT.SysValidation, 'Unsupported mime type');
    }
  }

  private async convertImage(
    image: Buffer,
    sourceFiletype: FileType,
    targetFiletype: FileType,
    options: ConvertOptions,
  ): AsyncFailable<ImageResult> {
    const [memLimit, timeLimit] = await Promise.all([
      this.sysPref.getNumberPreference(SysPreference.ConversionMemoryLimit),
      this.sysPref.getStringPreference(SysPreference.ConversionTimeLimit),
    ]);
    if (HasFailed(memLimit) || HasFailed(timeLimit)) {
      return Fail(FT.Internal, 'Failed to get conversion limits');
    }
    let timeLimitMS = ms(timeLimit as string);
    if (isNaN(timeLimitMS) || timeLimitMS === 0) timeLimitMS = 15 * 1000; // 15 seconds

    const sharpWrapper = new SharpWrapper(timeLimitMS, memLimit);
    const sharpOptions: SharpOptions = {
      animated: targetFiletype.category === SupportedFileTypeCategory.Animation,
    };
    const hasStarted = await sharpWrapper.start(
      image,
      sourceFiletype,
      sharpOptions,
    );
    if (HasFailed(hasStarted)) return hasStarted;

    // Do modifications
    if (options.height || options.width) {
      if (options.height && options.width) {
        sharpWrapper.operation('resize', {
          width: options.width,
          height: options.height,
          fit: 'fill',
          kernel: 'cubic',
          withoutEnlargement: options.shrinkonly,
        });
      } else {
        sharpWrapper.operation('resize', {
          width: options.width,
          height: options.height,
          fit: 'inside',
          kernel: 'cubic',

          withoutEnlargement: options.shrinkonly,
        });
      }
    }
    if (options.rotate) {
      sharpWrapper.operation('rotate', options.rotate, {
        background: 'transparent',
      });
    }
    if (options.flipx) {
      sharpWrapper.operation('flop');
    }
    if (options.flipy) {
      sharpWrapper.operation('flip');
    }
    if (options.noalpha) {
      sharpWrapper.operation('removeAlpha');
    }
    if (options.negative) {
      sharpWrapper.operation('negate');
    }
    if (options.greyscale) {
      sharpWrapper.operation('greyscale');
    }

    // Export
    const result = await sharpWrapper.finish(targetFiletype, options);
    if (HasFailed(result)) return result;

    return {
      image: result.data,
      filetype: targetFiletype.identifier,
    };
  }
}
