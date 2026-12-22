import { ApiProperty } from "@nestjs/swagger";
import { CERTIFICATION_MODES, type CertificationMode } from "../../../domain/trust-record.entity";

export class UploadAssetResponseDto {
  @ApiProperty()
  assetId!: string;

  @ApiProperty()
  trustRecordId!: string;

  @ApiProperty({ enum: CERTIFICATION_MODES, description: "full: reviewed AI analysis. private: only the file hash was certified (ADR-017)." })
  mode!: CertificationMode;

  @ApiProperty({
    description: "true when an asset with this SHA-256 already existed in this org (RF-012)",
  })
  duplicate!: boolean;
}
