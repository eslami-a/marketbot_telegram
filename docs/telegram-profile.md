# پروفایل تلگرام ربات — نام، توضیحات و لوگو (پیشنهادها)

هر بخش را مستقیماً در [@BotFather](https://t.me/BotFather) کپی-پیست کنید.

## ۱) نام و یوزرنیم (`/newbot`)
| نام نمایشی (فارسی) | یوزرنیم پیشنهادی | حس و حال |
|---|---|---|
| **بازارنگر** | `@bazar_negar_bot` | کوتاه، برندشدنی، حرفه‌ای |
| **تحلیلگر بازار** | `@tahlil_bazaar_bot` | توصیفی و واضح برای آگهی‌ها |
| **رصد بازار** | `@rasad_bazaar_bot` | مدرن، حس رصد لحظه‌ای |
| **قیمت‌یار** | `@gheymat_yar_bot` | صمیمی، مناسب مخاطب عام |

نکته‌ها:
- یوزرنیم فقط حروف لاتین، عدد و `_` و باید به `bot` ختم شود؛ اگر اشغال بود، عدد سال اضافه کنید (مثل `@bazar_negar_1405_bot`).
- پیشنهاد من: **«بازارنگر»** — برای نمونه‌کار و آگهی «ربات تحلیل بازار» هم به‌خوبی می‌نشیند.

## ۲) توضیحات ربات (`/setdescription`)
> این متن وقتی کاربر ربات را باز می‌کند دیده می‌شود.

```
تحلیل بازار ایران و جهان

قیمت لحظه‌ای دلار آزاد، طلای 18 عیار، سکه امامی، تتر، بیت‌کوین، اتریوم، اونس طلا، شاخص ترس و طمع و دامیننس بیت‌کوین.
ارزش ذاتی و حباب طلا و سکه، روند (SMA 20) و مومنتوم (RSI 14) و سناریوی قاعده‌محور با دلایل و ریسک‌ها.
وب‌اپ با نمودار تاریخچه قیمت دلار.

```

## ۳) متن کنار عکس پروفایل (`/setabouttext`)
```
تحلیل بازار ایران و جهان: قیمت، حباب، روند و سناریو.
```

## ۴) لوگو / عکس پروفایل (`/setuserpic`)
عکس مربعی (حداقل ۵۱۲×۵۱۲)، بدون متن فارسی/لاتین (هوش مصنوعی متن را خراب می‌کند). پرامپت آماده برای تولید تصویر:

```
Minimal flat vector logo avatar for a Persian market-analysis Telegram bot,
square 1:1: a stylized rising candlestick chart merged with a small gold coin
and a subtle dollar symbol, deep navy background, gold and emerald accents,
centered circular composition, rounded modern fintech style, soft shadows,
high contrast readable at small sizes, no text, no letters, no watermark.
```

پرامپت جایگزین (مینیمال‌تر):
```
Ultra-minimal geometric logo, dark navy circle, a single golden candlestick
chart with one emerald up-arrow and a tiny gold coin, flat design, Telegram
avatar style, no text, no gradient mesh, crisp edges.
```

لوگوی انتخاب‌شده در `docs/bot-avatar.png` ذخیره می‌شود.

## ۵) دکمهٔ وب‌اپ (Mini App)
`/mybots` → ربات → `Bot Settings` → `Menu Button` → `Configure menu button` → آدرس:
```
https://<worker-name>.<your-subdomain>.workers.dev
```

## ۶) وب‌هوک (یک‌بار، با باز کردن لینک در مرورگر)
```
https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<worker-name>.<subdomain>.workers.dev/webhook&secret_token=<BOT_SECRET>
```
پاسخ باید `{"ok":true,...}` باشد. بررسی: `.../getWebhookInfo`.
