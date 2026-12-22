import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Observable } from "rxjs";
import { uploadMulterOptions } from "./upload-limits";

/**
 * Accepts the single `file` field of an upload.
 *
 * `@nestjs/platform-express` 10 maps multer errors by message text, and newer
 * multer releases (needed for their security fixes) reworded one message and
 * added error codes. A `MulterError` that Nest leaves unmapped is still a
 * malformed request, so it is answered with 400 instead of 500. Any other
 * error passes through unchanged.
 */
@Injectable()
export class UploadFileInterceptor extends FileInterceptor("file", uploadMulterOptions) {
  override async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    try {
      return await super.intercept(context, next);
    } catch (error) {
      if (error instanceof Error && error.name === "MulterError") {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
