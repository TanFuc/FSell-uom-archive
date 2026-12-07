import { ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator'

export class TransferTemplateDto {
  @Type(() => Object)
  @IsString()
  @MaxLength(80)
  id: string

  @Type(() => Object)
  @IsString()
  @MaxLength(100)
  name: string

  @Type(() => Object)
  @IsString()
  @MaxLength(300)
  content: string
}

export class UpdatePaymentSettingsDto {
  @ApiPropertyOptional({
    description: 'Mẫu nội dung chuyển khoản; dùng {orderNumber} và {totalVND}',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TransferTemplateDto)
  transferTemplates?: TransferTemplateDto[]

  @ApiPropertyOptional({ description: 'ID mẫu nội dung chuyển khoản đang dùng' })
  @IsOptional()
  @Type(() => Object)
  @IsString()
  activeTemplateId?: string
  @ApiPropertyOptional({ description: 'URL ảnh mã QR thanh toán của cửa hàng' })
  @IsOptional()
  @Type(() => Object)
  @IsString()
  qrCodeUrl?: string

  @ApiPropertyOptional({ description: 'Tên ngân hàng (ví dụ: Vietcombank, Techcombank)' })
  @IsOptional()
  @Type(() => Object)
  @IsString()
  bankName?: string

  @ApiPropertyOptional({ description: 'Mã VietQR hoặc BIN ngân hàng, ví dụ MB hoặc 970422' })
  @IsOptional()
  @Type(() => Object)
  @IsString()
  bankId?: string

  @ApiPropertyOptional({ description: 'Số tài khoản ngân hàng' })
  @IsOptional()
  @Type(() => Object)
  @IsString()
  accountNumber?: string

  @ApiPropertyOptional({ description: 'Tên chủ tài khoản' })
  @IsOptional()
  @Type(() => Object)
  @IsString()
  accountHolder?: string

  @ApiPropertyOptional({ description: 'Hướng dẫn chuyển khoản' })
  @IsOptional()
  @Type(() => Object)
  @IsString()
  transferInstruction?: string

  @ApiPropertyOptional({
    description: 'Luôn đẩy đơn hàng chưa xác nhận chuyển khoản sang Sapo (mặc định: false)',
  })
  @IsOptional()
  @Type(() => Object)
  @IsBoolean()
  syncUnpaidOrdersToSapo?: boolean

  @ApiPropertyOptional({ description: 'Ghi chú thêm' })
  @IsOptional()
  @Type(() => Object)
  @IsString()
  note?: string
}
