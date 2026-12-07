'use client'

import React, { useState, useEffect } from 'react'
import {
  X,
  User,
  Lock,
  Phone,
  MapPin,
  Mail,
  KeyRound,
  FileText,
  ChevronRight,
  LogOut,
  CheckCircle2,
  Eye,
  EyeOff,
  AlertCircle,
  Plus,
  Pencil,
  Trash2,
  Star,
} from 'lucide-react'
import Link from 'next/link'
import { useLocale } from 'next-intl'
import { toast } from 'sonner'
import {
  useCustomerStore,
  getCustomerShippingAddresses,
  type CustomerShippingAddress,
} from '@/lib/customer-store'
import { api } from '@/lib/api'
import {
  isValidVietnamesePhone,
  normalizeVietnamesePhone,
  sanitizePhoneInput,
  VN_PHONE_ERROR_MESSAGE,
} from '@/lib/vn-phone'

interface CustomerProfileModalProps {
  isOpen: boolean
  onClose: () => void
}

function formatApiError(err: any, fallback: string): string {
  if (!err?.response) {
    return 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra kết nối hoặc thử lại sau.'
  }
  if (err.response.status === 401) {
    return 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.'
  }
  const msg = err.response?.data?.message
  if (Array.isArray(msg) && msg.length > 0) {
    return msg.join(' · ')
  }
  if (typeof msg === 'string' && msg.trim()) {
    return msg
  }
  return fallback
}

export function CustomerProfileModal({ isOpen, onClose }: CustomerProfileModalProps) {
  const locale = useLocale()
  const { customer, isAuthenticated, setCustomerAuth, updateCustomer, accessToken, logout } = useCustomerStore()

  const [activeTab, setActiveTab] = useState<'profile' | 'password'>('profile')

  // Profile form state
  const [fullName, setFullName] = useState('')
  const [addresses, setAddresses] = useState<CustomerShippingAddress[]>([])
  const [isLoadingAddresses, setIsLoadingAddresses] = useState(false)
  const [isSavingProfile, setIsSavingProfile] = useState(false)

  // Add / Edit shipping address inline form
  const [isAddressFormOpen, setIsAddressFormOpen] = useState(false)
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null)
  const [addrLabel, setAddrLabel] = useState('')
  const [addrRecipientName, setAddrRecipientName] = useState('')
  const [addrPhone, setAddrPhone] = useState('')
  const [addrText, setAddrText] = useState('')
  const [addrIsDefault, setAddrIsDefault] = useState(true)

  // Password form state
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [isChangingPassword, setIsChangingPassword] = useState(false)

  useEffect(() => {
    if (customer) {
      setFullName(customer.fullName || '')
      setAddresses(getCustomerShippingAddresses(customer))
    }
  }, [customer, isOpen])

  useEffect(() => {
    if (!isOpen || !isAuthenticated) return
    let cancelled = false
    setIsLoadingAddresses(true)
    Promise.all([
      api.customerGetMe().catch(() => null),
      api.customerGetShippingAddresses().catch(() => null),
    ])
      .then(([freshMe, freshList]) => {
        if (cancelled) return
        const resolvedList = Array.isArray(freshList)
          ? freshList
          : freshMe
          ? getCustomerShippingAddresses(freshMe)
          : null

        if (freshMe) {
          setFullName(freshMe.fullName || '')
          updateCustomer({
            ...freshMe,
            ...(resolvedList ? { shippingAddresses: resolvedList } : {}),
          })
        } else if (resolvedList) {
          updateCustomer({ shippingAddresses: resolvedList })
        }

        if (resolvedList) {
          setAddresses(
            getCustomerShippingAddresses({
              ...(freshMe || customer || { id: '', email: null, fullName: '' }),
              shippingAddresses: resolvedList,
            }),
          )
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingAddresses(false)
      })
    return () => {
      cancelled = true
    }
  }, [isOpen, isAuthenticated])

  if (!isOpen || !customer) return null

  const syncAddressList = (nextRaw: CustomerShippingAddress[]) => {
    const normalized = getCustomerShippingAddresses({ ...customer, shippingAddresses: nextRaw })
    const defaultAddr = normalized.find((a) => a.isDefault) || normalized[0]
    updateCustomer({
      phone: defaultAddr?.phone ?? customer.phone ?? null,
      address: defaultAddr?.address ?? null,
      shippingAddresses: normalized,
    })
    setAddresses(normalized)
  }

  const handleUpdateFullName = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!fullName.trim()) {
      toast.error('Vui lòng nhập họ và tên')
      return
    }
    setIsSavingProfile(true)
    try {
      const updated = await api.customerUpdateProfile({
        fullName: fullName.trim(),
      })
      if (accessToken) {
        setCustomerAuth({
          customer: {
            ...customer,
            ...updated,
            fullName: updated.fullName || fullName.trim(),
            shippingAddresses: getCustomerShippingAddresses(updated),
          },
          accessToken,
        })
      } else {
        updateCustomer({ ...updated, fullName: updated.fullName || fullName.trim() })
      }
      toast.success('Đã cập nhật họ tên thành công!')
    } catch (err: any) {
      toast.error(formatApiError(err, 'Không thể cập nhật thông tin lúc này'))
    } finally {
      setIsSavingProfile(false)
    }
  }

  const openNewAddressForm = () => {
    setEditingAddressId(null)
    setAddrLabel('')
    setAddrRecipientName(fullName.trim() || customer.fullName || '')
    setAddrPhone('')
    setAddrText('')
    setAddrIsDefault(addresses.length === 0)
    setIsAddressFormOpen(true)
  }

  const openEditAddressForm = (item: CustomerShippingAddress) => {
    setEditingAddressId(item.id)
    setAddrLabel(item.label || '')
    setAddrRecipientName(item.recipientName || fullName || '')
    setAddrPhone(item.phone || '')
    setAddrText(item.address || '')
    setAddrIsDefault(item.isDefault)
    setIsAddressFormOpen(true)
  }

  const handleSaveAddress = async () => {
    const cleanPhone = normalizeVietnamesePhone(addrPhone)
    const cleanAddress = addrText.trim()
    const cleanRecipient = addrRecipientName.trim() || fullName.trim() || customer.fullName || ''

    if (!cleanRecipient) {
      toast.error('Vui lòng nhập tên người nhận')
      return
    }
    if (!cleanPhone) {
      toast.error('Vui lòng nhập số điện thoại nhận hàng')
      return
    }
    if (!isValidVietnamesePhone(cleanPhone)) {
      toast.error(VN_PHONE_ERROR_MESSAGE)
      return
    }
    if (!cleanAddress) {
      toast.error('Vui lòng nhập địa chỉ giao hàng chi tiết')
      return
    }

    setIsSavingProfile(true)
    try {
      const payload = {
        label: addrLabel.trim(),
        recipientName: cleanRecipient,
        phone: cleanPhone,
        address: cleanAddress,
        isDefault: addrIsDefault || addresses.length === 0,
      }
      const res = editingAddressId
        ? await api.customerUpdateShippingAddress(editingAddressId, payload)
        : await api.customerCreateShippingAddress(payload)

      syncAddressList(res.shippingAddresses || [])
      toast.success(
        editingAddressId ? 'Đã cập nhật địa chỉ giao hàng!' : 'Đã thêm địa chỉ giao hàng mới!',
      )
      setIsAddressFormOpen(false)
      setEditingAddressId(null)
    } catch (err: any) {
      toast.error(formatApiError(err, 'Không thể lưu địa chỉ giao hàng lúc này'))
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleSetDefaultAddress = async (id: string) => {
    setIsSavingProfile(true)
    try {
      const res = await api.customerSetDefaultShippingAddress(id)
      syncAddressList(res.shippingAddresses || [])
      toast.success('Đã đặt làm thông tin giao hàng hiện tại!')
    } catch (err: any) {
      toast.error(formatApiError(err, 'Không thể cập nhật địa chỉ mặc định'))
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleDeleteAddress = async (id: string) => {
    setIsSavingProfile(true)
    try {
      const res = await api.customerDeleteShippingAddress(id)
      syncAddressList(res.shippingAddresses || [])
      toast.success('Đã xóa địa chỉ giao hàng!')
    } catch (err: any) {
      toast.error(formatApiError(err, 'Không thể xóa địa chỉ giao hàng'))
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newPassword || newPassword.length < 6) {
      toast.error('Mật khẩu mới phải có ít nhất 6 ký tự')
      return
    }

    if (newPassword !== confirmPassword) {
      toast.error('Mật khẩu xác nhận không khớp!')
      return
    }

    setIsChangingPassword(true)
    try {
      await api.customerChangePassword({
        currentPassword: currentPassword || undefined,
        newPassword,
      })

      toast.success('Đổi mật khẩu thành công!')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setActiveTab('profile')
    } catch (err: any) {
      toast.error(
        formatApiError(err, 'Đổi mật khẩu thất bại, vui lòng kiểm tra lại mật khẩu hiện tại'),
      )
    } finally {
      setIsChangingPassword(false)
    }
  }

  const isPasswordMatch = newPassword.length > 0 && newPassword === confirmPassword
  const isPasswordMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px] transition-opacity duration-150"
      />

      {/* Modal Dialog */}
      <div className="relative z-10 flex max-h-[calc(100dvh_-_2rem)] w-full max-w-lg flex-col overflow-hidden rounded-sm border border-stone-200 bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-[#FAF9F5] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-[#8C7E6A]/15 flex items-center justify-center text-[#4A4238] font-serif text-sm font-semibold border border-[#8C7E6A]/20">
              {customer.fullName?.charAt(0)?.toUpperCase() || 'U'}
            </div>
            <div>
              <h3 className="font-serif text-base font-semibold text-[#3D332A] line-clamp-1">
                {customer.fullName || 'Tài khoản thành viên'}
              </h3>
              <p className="text-[11px] text-[#8C7E6A] font-light truncate max-w-[240px]">
                {customer.email || 'ƯƠM. Archive Member'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 -mr-1 text-stone-400 hover:text-[#4A4238] transition-colors rounded"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <Link
          href={`/${locale}/my-orders`}
          onClick={onClose}
          className="group flex shrink-0 items-center gap-3 border-b border-stone-200 bg-white px-6 py-3 text-[#4A4238] transition-colors hover:bg-[#FAF9F5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#4A4238]"
        >
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#8C7E6A]/10 text-[#4A4238]"
            aria-hidden="true"
          >
            <FileText className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-medium uppercase tracking-[0.12em] leading-snug text-[#4A4238]">
              {locale === 'vi' ? 'Đơn hàng của tôi' : 'My orders'}
            </span>
            <span className="block text-[11px] font-light leading-snug text-stone-500">
              {locale === 'vi' ? 'Xem, thanh toán & theo dõi giao hàng' : 'View, pay & track delivery'}
            </span>
          </span>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-stone-400 transition-all group-hover:translate-x-0.5 group-hover:text-[#4A4238]"
            aria-hidden="true"
          />
        </Link>

        {/* Tab switcher */}
        <div className="flex shrink-0 border-b border-stone-200 bg-stone-50">
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`flex-1 py-3 text-xs uppercase tracking-[0.15em] border-b-2 transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'profile'
                ? 'text-[#4A4238] border-[#4A4238] bg-white font-semibold'
                : 'text-stone-400 hover:text-stone-600 border-transparent bg-stone-50 font-medium'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Thông tin & Địa chỉ</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('password')}
            className={`flex-1 py-3 text-xs uppercase tracking-[0.15em] border-b-2 transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'password'
                ? 'text-[#4A4238] border-[#4A4238] bg-white font-semibold'
                : 'text-stone-400 hover:text-stone-600 border-transparent bg-stone-50 font-medium'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Đổi mật khẩu</span>
          </button>
        </div>

        {/* Scrollable Form Content */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {/* Tab 1: Profile & Shipping Addresses */}
          {activeTab === 'profile' && (
            <div className="space-y-5">
              <form onSubmit={handleUpdateFullName} className="space-y-3">
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-[#4A4238] mb-1.5 font-semibold">
                    Họ và tên <span className="text-red-500">*</span>
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Nguyễn Văn A"
                        className="w-full border border-stone-200 bg-white px-3.5 py-2 text-xs text-[#4A4238] pl-9 font-normal focus:outline-none focus:border-[#4A4238] transition-colors rounded-xs"
                      />
                      <User className="w-4 h-4 text-stone-400 absolute left-3 top-2.5 pointer-events-none" />
                    </div>
                    <button
                      type="submit"
                      disabled={isSavingProfile}
                      className="shrink-0 px-4 py-2 bg-[#4A4238] text-white hover:bg-[#8C7E6A] disabled:bg-stone-300 transition-colors uppercase tracking-[0.14em] text-[11px] font-medium rounded-xs"
                    >
                      {isSavingProfile ? 'Đang lưu...' : 'Lưu tên'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-[#4A4238] mb-1.5 font-semibold">
                    Địa chỉ Email
                  </label>
                  <div className="relative">
                    <input
                      type="email"
                      disabled
                      value={customer.email || 'Chưa liên kết email'}
                      className="w-full border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs text-stone-500 pl-9 font-normal cursor-not-allowed rounded-xs"
                    />
                    <Mail className="w-4 h-4 text-stone-400 absolute left-3 top-2.5 pointer-events-none" />
                  </div>
                </div>
              </form>

              {/* Shipping Address Book */}
              <div className="border-t border-stone-200 pt-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-[11px] uppercase tracking-[0.14em] text-[#4A4238] font-semibold">
                      Sổ địa chỉ giao hàng ({addresses.length})
                    </h4>
                    <p className="text-[11px] text-stone-500 font-light">
                      Lưu nhiều SĐT & địa chỉ để chọn nhanh khi đặt hàng
                    </p>
                  </div>
                  {!isAddressFormOpen && (
                    <button
                      type="button"
                      onClick={openNewAddressForm}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#4A4238] text-[#4A4238] hover:bg-[#4A4238] hover:text-white transition-colors text-[11px] uppercase tracking-wider font-medium rounded-xs shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm mới</span>
                    </button>
                  )}
                </div>

                {/* Inline Add / Edit Form */}
                {isAddressFormOpen && (
                  <div className="border border-[#8C7E6A]/50 bg-[#FAF9F5] p-3.5 rounded-xs space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4A4238]">
                        {editingAddressId ? 'Chỉnh sửa địa chỉ' : 'Thêm địa chỉ giao hàng mới'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddressFormOpen(false)
                          setEditingAddressId(null)
                        }}
                        className="text-stone-400 hover:text-[#4A4238]"
                        aria-label="Hủy"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] uppercase tracking-wider text-stone-600 mb-1">
                          Nhãn gợi nhớ (tùy chọn)
                        </label>
                        <input
                          type="text"
                          value={addrLabel}
                          onChange={(e) => setAddrLabel(e.target.value)}
                          placeholder="Nhà riêng, Văn phòng..."
                          className="w-full border border-stone-200 bg-white px-3 py-2 text-xs text-[#4A4238] focus:outline-none focus:border-[#4A4238]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] uppercase tracking-wider text-stone-600 mb-1">
                          Tên người nhận <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={addrRecipientName}
                          onChange={(e) => setAddrRecipientName(e.target.value)}
                          placeholder="Nguyễn Văn A"
                          className="w-full border border-stone-200 bg-white px-3 py-2 text-xs text-[#4A4238] focus:outline-none focus:border-[#4A4238]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] uppercase tracking-wider text-stone-600 mb-1">
                        Số điện thoại <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <input
                          type="tel"
                          inputMode="tel"
                          maxLength={14}
                          value={addrPhone}
                          onChange={(e) => setAddrPhone(sanitizePhoneInput(e.target.value))}
                          placeholder="0912345678"
                          className={`w-full border bg-white px-3 py-2 pl-8 text-xs text-[#4A4238] focus:outline-none ${
                            addrPhone.trim() && !isValidVietnamesePhone(addrPhone)
                              ? 'border-red-400 focus:border-red-500'
                              : 'border-stone-200 focus:border-[#4A4238]'
                          }`}
                        />
                        <Phone className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-2.5 pointer-events-none" />
                      </div>
                      {addrPhone.trim() && !isValidVietnamesePhone(addrPhone) && (
                        <p className="mt-1 text-[10px] text-red-500">
                          Nhập đúng số điện thoại Việt Nam (10 chữ số, bắt đầu bằng 03, 05, 07, 08, 09)
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-[10px] uppercase tracking-wider text-stone-600 mb-1">
                        Địa chỉ nhận hàng chi tiết <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={addrText}
                          onChange={(e) => setAddrText(e.target.value)}
                          placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/thành phố"
                          className="w-full border border-stone-200 bg-white px-3 py-2 pl-8 text-xs text-[#4A4238] focus:outline-none focus:border-[#4A4238]"
                        />
                        <MapPin className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-2.5 pointer-events-none" />
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-[#4A4238] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={addrIsDefault}
                        onChange={(e) => setAddrIsDefault(e.target.checked)}
                        className="accent-[#4A4238]"
                      />
                      <span>Đặt làm thông tin giao hàng hiện tại (mặc định)</span>
                    </label>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddressFormOpen(false)
                          setEditingAddressId(null)
                        }}
                        className="px-3 py-1.5 text-xs text-stone-500 hover:text-[#4A4238]"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={isSavingProfile}
                        onClick={handleSaveAddress}
                        className="px-4 py-1.5 bg-[#4A4238] text-white hover:bg-[#8C7E6A] disabled:bg-stone-300 text-xs uppercase tracking-wider font-medium rounded-xs"
                      >
                        {isSavingProfile ? 'Đang lưu...' : 'Lưu địa chỉ'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Saved Addresses List */}
                {isLoadingAddresses && addresses.length === 0 ? (
                  <div className="border border-stone-200 bg-[#FAF9F5]/60 rounded-xs p-4 text-center text-xs text-stone-500 font-light">
                    Đang tải sổ địa chỉ giao hàng...
                  </div>
                ) : addresses.length === 0 ? (
                  <div className="border border-dashed border-stone-200 rounded-xs p-4 text-center text-xs text-stone-500 font-light">
                    Chưa có địa chỉ giao hàng nào được lưu. Bấm <strong>Thêm mới</strong> để tạo sổ địa chỉ cho các đơn hàng sau.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {addresses.map((item) => (
                      <div
                        key={item.id}
                        className={`rounded-xs border p-3 transition-colors ${
                          item.isDefault
                            ? 'border-[#4A4238] bg-[#FAF9F5]'
                            : 'border-stone-200 bg-white hover:border-stone-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-[#4A4238]">
                                {item.recipientName}
                              </span>
                              {item.label && (
                                <span className="rounded-xs bg-stone-100 border border-stone-200 px-1.5 py-0.5 text-[10px] text-stone-600">
                                  {item.label}
                                </span>
                              )}
                              {item.isDefault && (
                                <span className="inline-flex items-center gap-1 rounded-xs bg-[#4A4238] px-1.5 py-0.5 text-[10px] font-medium text-white">
                                  <Star className="w-2.5 h-2.5 fill-current" />
                                  Mặc định
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-stone-700 flex items-center gap-1.5">
                              <Phone className="w-3 h-3 text-[#8C7E6A] shrink-0" />
                              <span>{item.phone}</span>
                            </p>
                            <p className="text-xs text-stone-600 font-light flex items-start gap-1.5">
                              <MapPin className="w-3 h-3 text-[#8C7E6A] shrink-0 mt-0.5" />
                              <span className="break-words">{item.address}</span>
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={isSavingProfile}
                              onClick={() => openEditAddressForm(item)}
                              className="p-1.5 text-stone-400 hover:text-[#4A4238] rounded"
                              title="Chỉnh sửa"
                              aria-label="Chỉnh sửa địa chỉ"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isSavingProfile}
                              onClick={() => handleDeleteAddress(item.id)}
                              className="p-1.5 text-stone-400 hover:text-red-600 rounded"
                              title="Xóa"
                              aria-label="Xóa địa chỉ"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {!item.isDefault && (
                          <div className="mt-2 pt-2 border-t border-stone-100 flex justify-end">
                            <button
                              type="button"
                              disabled={isSavingProfile}
                              onClick={() => handleSetDefaultAddress(item.id)}
                              className="text-[11px] font-medium text-[#8C7E6A] hover:text-[#4A4238] transition-colors"
                            >
                              Đặt làm thông tin giao hàng hiện tại
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 2: Change Password */}
          {activeTab === 'password' && (
            <form onSubmit={handleChangePassword} className="space-y-4">
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-[#4A4238] mb-1.5 font-semibold">
                  Mật khẩu hiện tại
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full border border-stone-200 bg-white px-3.5 py-2.5 text-xs text-[#4A4238] pl-9 pr-10 font-normal focus:outline-none focus:border-[#4A4238] transition-colors rounded-xs"
                  />
                  <Lock className="w-4 h-4 text-stone-400 absolute left-3 top-3 pointer-events-none" />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute right-3 top-3 text-stone-400 hover:text-stone-600 transition-colors p-0.5"
                  >
                    {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[10px] text-stone-400 mt-1 font-light">
                  Nếu bạn đăng nhập bằng Facebook/Instagram lần đầu, có thể để trống ô này để tạo mật khẩu mới.
                </p>
              </div>

              <div>
                <label className="block text-[11px] uppercase tracking-wider text-[#4A4238] mb-1.5 font-semibold">
                  Mật khẩu mới <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                    className="w-full border border-stone-200 bg-white px-3.5 py-2.5 text-xs text-[#4A4238] pl-9 pr-10 font-normal focus:outline-none focus:border-[#4A4238] transition-colors rounded-xs"
                  />
                  <KeyRound className="w-4 h-4 text-stone-400 absolute left-3 top-3 pointer-events-none" />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-3 top-3 text-stone-400 hover:text-stone-600 transition-colors p-0.5"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] uppercase tracking-wider text-[#4A4238] mb-1.5 font-semibold">
                  Xác nhận mật khẩu mới <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu mới"
                    className={`w-full border bg-white px-3.5 py-2.5 text-xs text-[#4A4238] pl-9 pr-10 font-normal focus:outline-none transition-colors rounded-xs ${
                      isPasswordMismatch
                        ? 'border-red-400 focus:border-red-500'
                        : isPasswordMatch
                        ? 'border-emerald-500 focus:border-emerald-600'
                        : 'border-stone-200 focus:border-[#4A4238]'
                    }`}
                  />
                  <CheckCircle2
                    className={`w-4 h-4 absolute left-3 top-3 pointer-events-none transition-colors ${
                      isPasswordMatch ? 'text-emerald-600' : 'text-stone-400'
                    }`}
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-3 text-stone-400 hover:text-stone-600 transition-colors p-0.5"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {isPasswordMismatch && (
                  <p className="text-[11px] text-red-500 mt-1 flex items-center gap-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Mật khẩu xác nhận không khớp</span>
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isChangingPassword || isPasswordMismatch}
                className="w-full py-2.5 px-4 bg-[#4A4238] text-white hover:bg-[#8C7E6A] disabled:bg-stone-300 transition-colors uppercase tracking-[0.18em] text-xs font-semibold text-center shadow-xs mt-2 rounded-xs"
              >
                {isChangingPassword ? 'Đang xử lý...' : 'Xác nhận đổi mật khẩu'}
              </button>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-stone-200 bg-[#FAF9F5] px-6 py-3">
          <button
            type="button"
            onClick={() => {
              logout()
              onClose()
            }}
            className="flex items-center gap-1.5 text-xs font-medium text-stone-500 hover:text-red-600 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Đăng xuất</span>
          </button>
        </div>
      </div>
    </div>
  )
}
