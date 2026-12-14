import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtData, JwtDataSchema } from 'picsur-shared/dist/dto/jwt.dto';
import { EUser } from 'picsur-shared/dist/entities/user.entity';
import {
  AsyncFailable,
  Fail,
  FT,
  HasFailed,
} from 'picsur-shared/dist/types/failable';
import { UserDbService } from '../../collections/user-db/user-db.service.js';

@Injectable()
export class AuthManagerService {
  private readonly logger = new Logger(AuthManagerService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UserDbService,
  ) {}

  async createToken(user: EUser): AsyncFailable<string> {
    const tokenVersion = await this.usersService.getTokenVersion(user.id);
    if (HasFailed(tokenVersion)) return tokenVersion;

    const jwtData: JwtData = {
      uid: user.id,
      tv: tokenVersion,
    };

    // Validate to be sure, this makes client experience better
    // in case of any failures
    const result = JwtDataSchema.safeParse(jwtData);
    if (!result.success) {
      return Fail(FT.SysValidation, undefined, 'Invalid JWT: ' + result.error);
    }

    try {
      return await this.jwtService.signAsync(result.data);
    } catch (e) {
      return Fail(FT.Internal, undefined, "Couldn't create JWT: " + e);
    }
  }
}
