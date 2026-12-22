import { ApiProperty } from "@nestjs/swagger";
import {
  IsIn,
  IsInt,
  Matches,
  Min,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from "class-validator";
import { DEFAULT_MAX_UPLOAD_BYTES, resolveMaxUploadBytes } from "../../uploads/upload-limits";

/** Same limit as an upload, read per request so `MAX_UPLOAD_BYTES` applies. */
@ValidatorConstraint({ name: "maxUploadBytes" })
class MaxUploadBytesConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === "number" && value <= resolveMaxUploadBytes();
  }

  defaultMessage(): string {
    return `sizeBytes must not be greater than ${resolveMaxUploadBytes()}`;
  }
}

/** What the browser declares about a file it never sends (ADR-017). */
export class RegisterPrivateAssetDto {
  @ApiProperty({ description: "SHA-256 of the file, 64 lowercase hex characters" })
  @Matches(/^[0-9a-f]{64}$/, { message: "sha256 must be 64 lowercase hex characters" })
  sha256!: string;

  @ApiProperty({ enum: ["application/pdf"] })
  @IsIn(["application/pdf"])
  mimeType!: string;

  @ApiProperty({ minimum: 1, description: `Up to MAX_UPLOAD_BYTES (default ${DEFAULT_MAX_UPLOAD_BYTES})` })
  @IsInt()
  @Min(1)
  @Validate(MaxUploadBytesConstraint)
  sizeBytes!: number;
}
