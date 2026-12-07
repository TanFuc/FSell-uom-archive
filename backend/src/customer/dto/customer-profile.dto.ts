import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator'

export class ShippingAddressItemDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  id?: string

  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string

  @IsString()
  @MaxLength(120)
  recipientName: string

  @IsString()
  @MaxLength(30)
  phone: string

  @IsString()
  @MaxLength(500)
  address: string

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean
}

export class UpdateCustomerProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fullName?: string

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ShippingAddressItemDto)
  shippingAddresses?: ShippingAddressItemDto[]
}

export class SaveShippingAddressDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string

  @IsString({ message: 'Vui lòng nhập họ và tên người nhận' })
  @MaxLength(120)
  recipientName: string

  @IsString({ message: 'Vui lòng nhập số điện thoại' })
  @MaxLength(30)
  phone: string

  @IsString({ message: 'Vui lòng nhập địa chỉ giao hàng chi tiết' })
  @MaxLength(500)
  address: string

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean
}

export class ChangeCustomerPasswordDto {
  @IsOptional()
  @IsString()
  currentPassword?: string

  @IsString()
  @MinLength(6, { message: 'Mật khẩu mới phải có tối thiểu 6 ký tự' })
  newPassword: string
}

