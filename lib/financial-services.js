"use strict";

// Read-only readiness information for regulated financial-service integrations.
// No identity or banking data is accepted or stored by these endpoints.
function getFinancialServiceStatus() {
  return {
    service: "noor-al-quran-financial-services",
    mode: "guide_only",
    updatedAt: new Date().toISOString(),
    services: {
      shahkar: {
        title: "استعلام شاهکار",
        status: "not_connected",
        providerConnected: false,
        requirements: [
          "قرارداد یا مجوز دسترسی از مسیر رسمی و مجاز",
          "مستندات فنی معتبر ارائه‌دهنده",
          "احراز هویت و رضایت صریح کاربر در فرایند امن",
          "حداقل‌سازی داده و سیاست نگهداری/حذف اطلاعات"
        ]
      },
      creditInquiry: {
        title: "اعتبارسنجی بانکی",
        status: "not_connected",
        providerConnected: false,
        requirements: [
          "توافق با شرکت اعتبارسنجی یا ارائه‌دهنده مجاز",
          "مستندات API و شرایط استفاده",
          "رضایت آگاهانه صاحب اطلاعات و احراز هویت",
          "نمایش منبع، تاریخ گزارش و محدودیت‌های نتیجه"
        ]
      }
    },
    privacy: {
      acceptsNationalId: false,
      acceptsMobileNumber: false,
      storesInquiryResults: false,
      message: "این API فقط وضعیت اتصال را اعلام می‌کند و هیچ اطلاعات هویتی یا بانکی دریافت نمی‌کند."
    }
  };
}

function registerFinancialServiceRoutes(app) {
  app.get("/api/financial-services/status", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(getFinancialServiceStatus());
  });
}

module.exports = { getFinancialServiceStatus, registerFinancialServiceRoutes };
