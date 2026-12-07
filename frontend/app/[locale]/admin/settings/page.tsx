'use client'

import { zodResolver } from '@hookform/resolvers/zod'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import * as z from 'zod'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormDescription,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/lib/api'
import { DEFAULT_SOCIAL_LINKS, DEFAULT_EXCHANGE_RATE } from '@/lib/constants'
import { getTransferContent, getVietQrUrl } from '@/lib/payment-qr'
import { QrCode, Building, CreditCard, User, Trash2 } from 'lucide-react'
import { GlobalCacheManager } from '@/components/admin/GlobalCacheManager'

const socialLinksSchema = z.object({
  facebookPageUrl: z.string().url('Must be a valid URL').optional().or(z.literal('')),
  instagramUsername: z.string().min(1, 'Instagram username is required'),
})

const exchangeRateSchema = z.object({
  rate: z.coerce.number().min(1, 'Rate must be positive'),
})

type SocialLinksFormValues = z.infer<typeof socialLinksSchema>
type ExchangeRateFormValues = z.infer<typeof exchangeRateSchema>

export default function SettingsPage() {
  const locale = useLocale()
  const t = useTranslations('admin')
  const { toast } = useToast()
  const [isLoading, setIsLoading] = useState(true)
  const [isSavingSocial, setIsSavingSocial] = useState(false)
  const [isSavingRate, setIsSavingRate] = useState(false)
  const [isRecalculatingUsd, setIsRecalculatingUsd] = useState(false)

  const [paymentSettings, setPaymentSettings] = useState({
    qrCodeUrl: '',
    bankName: 'MB Bank',
    bankId: 'MB',
    accountNumber: '',
    accountHolder: '',
    transferInstruction:
      'Vui lòng ghi rõ nội dung chuyển khoản là [Mã đơn hàng] để hệ thống xử lý nhanh chóng.',
    transferTemplates: [] as { id: string; name: string; content: string }[],
    activeTemplateId: '',
    syncUnpaidOrdersToSapo: false,
  })
  const [savedPaymentSettings, setSavedPaymentSettings] = useState<typeof paymentSettings | null>(null)
  const [isSavingPayment, setIsSavingPayment] = useState(false)
  const [cacheVersion, setCacheVersion] = useState('v1.0')

  const socialForm = useForm<SocialLinksFormValues>({
    resolver: zodResolver(socialLinksSchema),
    defaultValues: DEFAULT_SOCIAL_LINKS,
  })

  const rateForm = useForm<ExchangeRateFormValues>({
    resolver: zodResolver(exchangeRateSchema),
    defaultValues: { rate: DEFAULT_EXCHANGE_RATE },
  })

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const [social, rate, payment, siteContent] = await Promise.all([
          api.getSocialLinks(),
          api.getExchangeRate(),
          api.getPaymentSettings(),
          api.getSiteContent().catch(() => ({}) as any),
        ])

        if (siteContent && siteContent['system.client_cache_version']) {
          setCacheVersion(siteContent['system.client_cache_version'])
        }

        socialForm.reset({
          facebookPageUrl: social.facebookPageUrl || '',
          instagramUsername: social.instagramUsername || '',
        })

        rateForm.reset({ rate: rate.rate })

        if (payment) {
          const loaded = {
            qrCodeUrl: payment.qrCodeUrl || '',
            bankName: payment.bankName || 'MB Bank',
            bankId: payment.bankId || (payment.bankName === 'MB Bank' ? 'MB' : ''),
            accountNumber: payment.accountNumber || '',
            accountHolder: payment.accountHolder || '',
            transferInstruction: payment.transferInstruction || '',
            transferTemplates:
              Array.isArray(payment.transferTemplates) ? payment.transferTemplates : [],
            activeTemplateId: payment.activeTemplateId || '',
            syncUnpaidOrdersToSapo: Boolean(payment.syncUnpaidOrdersToSapo),
          }
          setPaymentSettings(loaded)
          setSavedPaymentSettings(loaded)
        }
      } catch (error) {
        console.error('Failed to fetch settings:', error)
      } finally {
        setIsLoading(false)
      }
    }

    fetchSettings()
  }, [socialForm, rateForm])

  const onSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!savedPaymentSettings) return
    setIsSavingPayment(true)
    try {
      const changed = Object.fromEntries(
        (Object.keys(paymentSettings) as (keyof typeof paymentSettings)[])
          .filter((key) => JSON.stringify(paymentSettings[key]) !== JSON.stringify(savedPaymentSettings[key]))
          .map((key) => [key, paymentSettings[key]]),
      )
      if (Object.keys(changed).length) {
        await api.updatePaymentSettings(changed)
        setSavedPaymentSettings(paymentSettings)
      }
      toast({
        title: locale === 'vi' ? 'Thành công' : 'Success',
        description:
          locale === 'vi' ? 'Đã lưu cấu hình thanh toán chuyển khoản' : 'Payment settings saved',
      })
    } catch (error: any) {
      const message = error?.response?.data?.message
      toast({
        title: locale === 'vi' ? 'Lỗi' : 'Error',
        description:
          (Array.isArray(message) ? message.join(' · ') : message) ||
          (locale === 'vi' ? 'Không thể lưu cấu hình thanh toán' : 'Failed to save payment settings'),
        variant: 'destructive',
      })
    } finally {
      setIsSavingPayment(false)
    }
  }

  const previewContent = getTransferContent(
    paymentSettings.transferTemplates,
    paymentSettings.activeTemplateId,
    'UOM-123456',
    150000,
  )
  const previewQrUrl = getVietQrUrl(
    paymentSettings.bankId,
    paymentSettings.accountNumber,
    paymentSettings.accountHolder,
    150000,
    previewContent,
  )

  const onSubmitSocial = async (data: SocialLinksFormValues) => {
    setIsSavingSocial(true)
    try {
      await api.updateSocialLinks({
        facebookPageUrl: data.facebookPageUrl || '',
        instagramUsername: data.instagramUsername,
      })
      toast({ title: t('success'), description: t('socialLinksUpdated') })
    } catch (error) {
      toast({ title: t('error'), description: t('failedToUpdate'), variant: 'destructive' })
    } finally {
      setIsSavingSocial(false)
    }
  }

  const onSubmitRate = async (data: ExchangeRateFormValues) => {
    setIsSavingRate(true)
    try {
      const result = await api.updateExchangeRate(data.rate)
      const updatedCount = result.updatedProducts ?? 0
      toast({
        title: t('success'),
        description:
          locale === 'vi'
            ? `Đã cập nhật tỷ giá. Đã tính toán lại cho ${updatedCount} sản phẩm.`
            : `Exchange rate updated. Recalculated ${updatedCount} products.`,
      })
    } catch (error) {
      toast({ title: t('error'), description: t('failedToUpdate'), variant: 'destructive' })
    } finally {
      setIsSavingRate(false)
    }
  }

  const onRecalculateUsd = async () => {
    setIsRecalculatingUsd(true)
    try {
      const result = await api.recalculateUsdPrices()
      toast({
        title: t('success'),
        description: t('recalculateUsdSuccess', {
          count: result.updatedProducts ?? 0,
          rate: result.rate.toLocaleString(),
        }),
      })
    } catch {
      toast({ title: t('error'), description: t('recalculateUsdFailed'), variant: 'destructive' })
    } finally {
      setIsRecalculatingUsd(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <span className="text-muted-foreground">{t('loading')}...</span>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-2xl">{t('settings')}</h1>
        <p className="text-muted-foreground">{t('configureSettings')}</p>
      </div>

      <div className="grid gap-6">
        {/* Global Client Cache & UI Reset Manager */}
        <GlobalCacheManager initialVersion={cacheVersion} />

        {/* Social Links */}
        <Card>
          <CardHeader>
            <CardTitle className="uppercase tracking-wide">{t('socialLinks')}</CardTitle>
            <CardDescription>{t('settingsDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...socialForm}>
              <form onSubmit={socialForm.handleSubmit(onSubmitSocial)} className="space-y-4">
                <FormField
                  control={socialForm.control}
                  name="facebookPageUrl"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('facebookUrl')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder="https://m.me/uomarchive" />
                      </FormControl>
                      <FormDescription>{t('facebookUrlFormat')}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={socialForm.control}
                  name="instagramUsername"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('instagramUsername')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder="uomarchive" />
                      </FormControl>
                      <FormDescription>{t('instagramUsernameHint')}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <Button type="submit" disabled={isSavingSocial} className="w-full sm:w-auto">
                  {isSavingSocial ? t('loading') : t('save')}
                </Button>
              </form>
            </Form>
          </CardContent>
        </Card>

        {/* Exchange Rate */}
        <Card>
          <CardHeader>
            <CardTitle className="uppercase tracking-wide">{t('exchangeRate')}</CardTitle>
            <CardDescription>{t('exchangeRateDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...rateForm}>
              <form onSubmit={rateForm.handleSubmit(onSubmitRate)} className="space-y-4">
                <FormField
                  control={rateForm.control}
                  name="rate"
                  render={({ field }) => (
                    <FormItem className="w-full sm:max-w-xs">
                      <FormLabel>{t('usdToVnd')}</FormLabel>
                      <FormControl>
                        <Input {...field} type="number" />
                      </FormControl>
                      <FormDescription>
                        {t('currentRate', { rate: rateForm.watch('rate').toLocaleString() })}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button type="submit" disabled={isSavingRate} className="w-full sm:w-auto">
                    {isSavingRate ? t('loading') : t('save')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isRecalculatingUsd}
                    onClick={onRecalculateUsd}
                    className="w-full sm:w-auto"
                  >
                    {isRecalculatingUsd ? t('loading') : t('recalculateUsdPrices')}
                  </Button>
                </div>
              </form>
            </Form>
          </CardContent>
        </Card>

        {/* Cài đặt Thanh toán chuyển khoản (Mã QR & Tài khoản ngân hàng) */}
        <Card className="shadow-xs border border-neutral-200">
          <CardHeader>
            <div className="flex items-center gap-2">
              <QrCode className="h-5 w-5 text-[#8C7E6A]" />
              <CardTitle className="text-sm font-semibold uppercase tracking-wide">
                {locale === 'vi' ? 'Thanh toán chuyển khoản & Mã QR' : 'Bank Transfer & QR Code'}
              </CardTitle>
            </div>
            <CardDescription>
              {locale === 'vi'
                ? 'Mã VietQR được tạo riêng cho mỗi đơn với đúng số tiền và nội dung chuyển khoản.'
                : 'A VietQR code is generated for each order with its exact amount and transfer memo.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSubmitPayment} className="space-y-6">
              {/* Thông tin tài khoản ngân hàng */}
              <div className="grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-700">
                    <Building className="h-3.5 w-3.5 text-[#8C7E6A]" />
                    <span>{locale === 'vi' ? 'Tên ngân hàng' : 'Bank Name'}</span>
                  </label>
                  <Input
                    value={paymentSettings.bankName}
                    onChange={(e) =>
                      setPaymentSettings((prev) => ({ ...prev, bankName: e.target.value }))
                    }
                    placeholder="Ví dụ: MB Bank, Vietcombank, Techcombank..."
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-neutral-700">
                    {locale === 'vi' ? 'Mã ngân hàng VietQR' : 'VietQR Bank ID'}
                  </label>
                  <Input
                    value={paymentSettings.bankId}
                    onChange={(e) =>
                      setPaymentSettings((prev) => ({ ...prev, bankId: e.target.value.trim() }))
                    }
                    placeholder="MB, VCB hoặc mã BIN 6 số"
                    pattern="([0-9]{6}|[A-Za-z0-9]{2,20})"
                    className="font-mono text-xs"
                  />
                  <p className="text-[11px] text-neutral-500">
                    {locale === 'vi'
                      ? 'Dùng mã viết tắt hoặc mã BIN trong danh sách VietQR.'
                      : 'Use the bank abbreviation or six-digit BIN from VietQR.'}
                    {' '}
                    <a href="https://www.vietqr.io/api-bank" target="_blank" rel="noreferrer" className="underline">
                      {locale === 'vi' ? 'Tra cứu mã ngân hàng' : 'Find bank ID'}
                    </a>
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-700">
                    <CreditCard className="h-3.5 w-3.5 text-[#8C7E6A]" />
                    <span>{locale === 'vi' ? 'Số tài khoản' : 'Account Number'}</span>
                  </label>
                  <Input
                    value={paymentSettings.accountNumber}
                    onChange={(e) =>
                      setPaymentSettings((prev) => ({ ...prev, accountNumber: e.target.value }))
                    }
                    placeholder="Ví dụ: 0987654321..."
                    className="font-mono text-xs font-medium"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-neutral-700">
                    <User className="h-3.5 w-3.5 text-[#8C7E6A]" />
                    <span>{locale === 'vi' ? 'Tên chủ tài khoản' : 'Account Holder Name'}</span>
                  </label>
                  <Input
                    value={paymentSettings.accountHolder}
                    onChange={(e) =>
                      setPaymentSettings((prev) => ({ ...prev, accountHolder: e.target.value }))
                    }
                    placeholder="Ví dụ: NGUYEN VAN A / UOM ARCHIVE..."
                    className="text-xs font-medium uppercase"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-xs font-semibold text-neutral-700">
                    {locale === 'vi' ? 'Ghi chú chuyển khoản cho khách' : 'Transfer note for customers'}
                  </label>
                  <Textarea
                    value={paymentSettings.transferInstruction}
                    onChange={(e) =>
                      setPaymentSettings((prev) => ({
                        ...prev,
                        transferInstruction: e.target.value,
                      }))
                    }
                    rows={2}
                    placeholder="Vui lòng ghi rõ nội dung chuyển khoản là [Mã đơn hàng] để hệ thống xử lý nhanh chóng."
                    className="resize-none text-xs"
                  />
                </div>
              </div>

              <div className="space-y-4 border-t border-neutral-200 pt-5">
                <div>
                  <h3 className="text-sm font-semibold text-[#4A4238]">
                    Mẫu nội dung chuyển khoản
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Dùng {'{orderNumber}'} cho mã đơn và {'{totalVND}'} cho số tiền. Nội dung không
                    dấu, tối đa 50 ký tự sau khi thay biến; mẫu đang dùng được đưa vào QR của từng
                    đơn.
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" name="activeTemplate" checked={!paymentSettings.activeTemplateId} onChange={() => setPaymentSettings((prev) => ({ ...prev, activeTemplateId: '' }))} />
                  {locale === 'vi' ? 'Mặc định: dùng mã đơn hàng' : 'Default: use the order number'}
                </label>
                {paymentSettings.transferTemplates.map((template, index) => (
                  <div
                    key={template.id}
                    className="grid gap-3 rounded border border-neutral-200 p-3 sm:grid-cols-[1fr_2fr_auto]"
                  >
                    <Input
                      aria-label="Tên mẫu"
                      value={template.name}
                      placeholder="Tên mẫu"
                      onChange={(event) =>
                        setPaymentSettings((prev) => ({
                          ...prev,
                          transferTemplates: prev.transferTemplates.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, name: event.target.value } : item,
                          ),
                        }))
                      }
                    />
                    <Input
                      aria-label="Nội dung mẫu"
                      value={template.content}
                      placeholder="VD: UOM {orderNumber}"
                      onChange={(event) =>
                        setPaymentSettings((prev) => ({
                          ...prev,
                          transferTemplates: prev.transferTemplates.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, content: event.target.value } : item,
                          ),
                        }))
                      }
                    />
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1 whitespace-nowrap text-xs">
                        <input
                          type="radio"
                          name="activeTemplate"
                          checked={paymentSettings.activeTemplateId === template.id}
                          onChange={() =>
                            setPaymentSettings((prev) => ({
                              ...prev,
                              activeTemplateId: template.id,
                            }))
                          }
                        />{' '}
                        Đang dùng
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label="Xóa mẫu"
                        onClick={() =>
                          setPaymentSettings((prev) => ({
                            ...prev,
                            transferTemplates: prev.transferTemplates.filter(
                              (item) => item.id !== template.id,
                            ),
                            activeTemplateId:
                              prev.activeTemplateId === template.id ? '' : prev.activeTemplateId,
                          }))
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setPaymentSettings((prev) => ({
                      ...prev,
                      transferTemplates: [
                        ...prev.transferTemplates,
                        { id: crypto.randomUUID(), name: '', content: '{orderNumber}' },
                      ],
                    }))
                  }
                >
                  Thêm mẫu
                </Button>
              </div>

              <div className="space-y-3 border-t border-neutral-200 pt-5">
                <h3 className="text-sm font-semibold text-[#4A4238]">
                  {locale === 'vi' ? 'Đồng bộ đơn hàng sang Sapo' : 'Sapo order sync'}
                </h3>
                <label className="flex items-start gap-3 rounded-sm border border-neutral-200 bg-neutral-50/70 p-3.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={paymentSettings.syncUnpaidOrdersToSapo}
                    onChange={(event) =>
                      setPaymentSettings((prev) => ({
                        ...prev,
                        syncUnpaidOrdersToSapo: event.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 accent-[#4A4238]"
                  />
                  <span className="space-y-1 text-xs">
                    <span className="block font-semibold text-[#4A4238]">
                      {locale === 'vi'
                        ? 'Luôn nhận / gửi đơn hàng chưa chuyển khoản sang Sapo'
                        : 'Always send unpaid orders to Sapo'}
                    </span>
                    <span className="block text-neutral-500 leading-relaxed">
                      {locale === 'vi'
                        ? 'Mặc định tắt: chỉ gửi đơn sang Sapo khi khách bấm "Xác nhận đã chuyển khoản" hoặc tải lên biên lai chuyển khoản.'
                        : 'Off by default: only push orders to Sapo after the customer confirms transfer or uploads payment proof.'}
                    </span>
                  </span>
                </label>
              </div>

              <div className="space-y-3 border-t border-neutral-200 pt-5">
                <h3 className="text-sm font-semibold text-[#4A4238]">
                  {locale === 'vi' ? 'Xem trước QR theo đơn mẫu' : 'Sample order QR preview'}
                </h3>
                <p className="text-xs text-neutral-500">
                  {locale === 'vi'
                    ? 'Đơn UOM-123456 · 150.000 ₫ · Nội dung: '
                    : 'Order UOM-123456 · 150,000 ₫ · Memo: '}
                  {previewContent}
                </p>
                {previewQrUrl ? (
                  <img
                    src={previewQrUrl}
                    alt="VietQR preview"
                    className="h-48 w-48 border border-neutral-200 bg-white object-contain"
                  />
                ) : (
                  <p className="text-xs text-amber-700">
                    {locale === 'vi'
                      ? 'Nhập mã ngân hàng và số tài khoản để xem QR.'
                      : 'Enter bank ID and account number to preview the QR.'}
                  </p>
                )}
                {paymentSettings.qrCodeUrl && (
                  <p className="text-xs text-neutral-500">
                    {locale === 'vi'
                      ? 'Ảnh QR đã tải lên trước đây chỉ được dùng dự phòng nếu chưa cấu hình đủ VietQR.'
                      : 'Previously uploaded QR is used only until VietQR is fully configured.'}
                  </p>
                )}
              </div>

              <Button
                type="submit"
                disabled={isSavingPayment || !savedPaymentSettings}
                className="w-full bg-[#4A4238] text-white hover:bg-[#8C7E6A] sm:w-auto"
              >
                {isSavingPayment
                  ? locale === 'vi'
                    ? 'Đang lưu...'
                    : 'Saving...'
                  : locale === 'vi'
                    ? 'Lưu cấu hình thanh toán'
                    : 'Save Payment Settings'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
