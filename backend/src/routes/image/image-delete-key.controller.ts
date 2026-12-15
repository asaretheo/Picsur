import { Body, Controller, Get, Param, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  ImageDeleteWithKeyRequest,
  ImageDeleteWithKeyResponse,
} from 'picsur-shared/dist/dto/api/image-manage.dto';
import { Permission } from 'picsur-shared/dist/dto/permissions.enum';
import { HasFailed, ThrowIfFailed } from 'picsur-shared/dist/types/failable';
import { RequiredPermissions } from '../../decorators/permissions.decorator.js';
import {
  Returns,
  ReturnsAnything,
} from '../../decorators/returns.decorator.js';
import { ImageManagerService } from '../../managers/image/image.service.js';

// Deleting with a delete key is meant for anyone holding the key (e.g. a
// ShareX delete link opened while logged out), so these routes only need the
// ImageDeleteKey permission and not the ImageUpload permission of the
// ImageManageController (the guard combines class and method permissions)
@Controller('api/image')
@RequiredPermissions(Permission.ImageDeleteKey)
export class ImageDeleteKeyController {
  constructor(private readonly imagesService: ImageManagerService) {}

  @Post('delete/key')
  @RequiredPermissions(Permission.ImageDeleteKey)
  @Returns(ImageDeleteWithKeyResponse)
  async deleteImageWithKeyGet(
    @Body() body: ImageDeleteWithKeyRequest,
  ): Promise<ImageDeleteWithKeyResponse> {
    return ThrowIfFailed(
      await this.imagesService.deleteWithKey(body.id, body.key),
    );
  }

  // Opening a delete link only shows a confirmation page, link previews in chat
  // apps or mail scanners that fetch the url must not delete the image
  @Get('delete/:id/:key')
  @RequiredPermissions(Permission.ImageDeleteKey)
  @ReturnsAnything()
  async deleteImageWithKeyConfirm(
    @Param() params: ImageDeleteWithKeyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ): Promise<string> {
    const escape = (s: string) => s.replace(/[^a-zA-Z0-9-]/g, '');
    const action = `/api/image/delete/${escape(params.id)}/${escape(params.key)}`;
    res.type('text/html; charset=utf-8');
    res.header('Cache-Control', 'no-store');
    res.header('Referrer-Policy', 'no-referrer');
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Delete image</title></head>
<body style="font-family: sans-serif; max-width: 30rem; margin: 4rem auto; padding: 0 1rem">
<h1>Delete this image?</h1>
<p>This can not be undone.</p>
<form method="post" action="${action}"><button type="submit">Delete image</button></form>
</body>
</html>`;
  }

  @Post('delete/:id/:key')
  @RequiredPermissions(Permission.ImageDeleteKey)
  @ReturnsAnything()
  async deleteImageWithKeyPost(
    @Param() params: ImageDeleteWithKeyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ): Promise<string> {
    const image = await this.imagesService.deleteWithKey(params.id, params.key);
    if (HasFailed(image)) {
      res.header('Location', '/error/delete-failure');
      res.code(302);
      return 'Failed to delete image';
    }

    res.header('Location', '/error/delete-success');
    res.code(302);
    return 'Successsfully deleted image';
  }
}
