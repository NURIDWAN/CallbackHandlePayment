# payment-callback-service

Web service untuk handle callback payment gateway **Faspay** dan **SingaPay** dengan sistem **Payment ID Prefix**.

Dibangun menyamakan implementasi dari dua project:
- **survey** — menggunakan Faspay (`bill_no`) dan SingaPay Payment Link (`reff_no = RC+uniqid`)
- **GrapadiStrategix** — menggunakan SingaPay VA/QRIS (`reff_no = INV-YYYYMMDD-...`) dan SingaPay Disbursement

## Tech Stack

- **Runtime**: Node.js >= 18
- **Framework**: Fastify v4
- **Docs**: Swagger UI (`/docs`)
- **Security**: Signature verification per gateway

---

## Struktur Project

```
payment-callback-service/
├── src/
│   ├── config/index.js              # Env config (Faspay + SingaPay)
│   ├── services/
│   │   ├── prefix.service.js        # Generate/parse/validate Payment ID
│   │   └── payment.service.js       # Signature verification + normalisasi payload
│   ├── routes/
│   │   ├── health.js                # GET /health, GET /prefixes
│   │   └── callback/
│   │       ├── midtrans.js          # POST /callback/faspay + GET /callback/faspay/return
│   │       ├── xendit.js            # POST /callback/singapay
│   │       ├── duitku.js            # POST /callback/singapay/disbursement
│   │       └── generic.js           # POST /callback/generic + POST /callback/generate-id
│   └── app.js
├── .env.example
├── package.json
└── README.md
```

---

## Payment ID Prefix

| Prefix | Gateway  | Format | Contoh | Source |
|--------|----------|--------|--------|--------|
| `BILL` | Faspay   | `BILL-YYYYMMDD-RANDOM8` | `BILL-20240427-A1B2C3D4` | survey |
| `RC`   | SingaPay | `RC{ALPHANUM}` *(legacy)* | `RC65F3A1B2C3D4` | survey |
| `INV`  | SingaPay | `INV-YYYYMMDD-RANDOM8`  | `INV-20240427-X9Y8Z7W6` | GrapadiStrategix |
| `DSB`  | SingaPay | `DSB-YYYYMMDD-RANDOM8`  | `DSB-20240427-K1L2M3N4` | GrapadiStrategix |

---

## API Endpoints

| Method | Path                            | Keterangan |
|--------|---------------------------------|------------|
| GET    | `/health`                       | Health check |
| GET    | `/prefixes`                     | List prefix terdaftar |
| GET    | `/docs`                         | Swagger UI |
| POST   | `/callback/faspay`              | Faspay payment notification webhook |
| GET    | `/callback/faspay/return`       | Faspay return URL (customer redirect) |
| POST   | `/callback/singapay`            | SingaPay payment webhook (VA/QRIS/Payment Link) |
| POST   | `/callback/singapay/disbursement` | SingaPay disbursement (payout) webhook |
| POST   | `/callback/generic`             | Generic webhook (gateway resolved by prefix) |
| POST   | `/callback/generate-id`         | Generate Payment ID baru |

---

## Setup & Run

```bash
npm install
cp .env.example .env
# Edit .env sesuai konfigurasi

npm run dev    # development (hot reload)
npm start      # production
```

---

## Verifikasi Signature

| Gateway | Metode | Detail |
|---------|--------|--------|
| Faspay | `sha1(md5(userId + password + bill_no + payment_status_code))` | Matches `FaspayService::generateSignature()` |
| SingaPay payment | `HMAC-SHA256(sorted JSON body, webhook_secret)` → `X-Signature` header | Matches `WebhookService::validateWebhookSignature()` |
| SingaPay disbursement | `X-PARTNER-ID` == `SINGAPAY_API_KEY` (production only) | Matches `SingaPayWebhookController::handleDisbursement()` |

Set `SINGAPAY_MODE=mock` untuk skip semua validasi signature saat development/testing.

---

## Contoh Request

### Generate BILL ID (Faspay)
```bash
curl -X POST http://localhost:3000/callback/generate-id \
  -H "Content-Type: application/json" \
  -d '{"prefix": "BILL"}'
# → {"paymentId":"BILL-20240427-A1B2C3D4","prefix":"BILL","gateway":"faspay","isLegacy":false}
```

### Generate RC ID legacy (SingaPay survey)
```bash
curl -X POST http://localhost:3000/callback/generate-id \
  -H "Content-Type: application/json" \
  -d '{"prefix": "RC", "legacy": true}'
# → {"paymentId":"RC65F3A1B2","prefix":"RC","gateway":"singapay","isLegacy":true}
```

### Test Faspay notification (SINGAPAY_MODE=mock / tanpa signature check)
```bash
curl -X POST http://localhost:3000/callback/faspay \
  -H "Content-Type: application/json" \
  -d '{
    "bill_no": "BILL-20240427-A1B2C3D4",
    "trx_id": "FP-TRX-001",
    "payment_status_code": "2",
    "payment_channel": "BCA VA",
    "payment_total": "150000",
    "signature": "<sha1(md5(...))>"
  }'
```

### Test SingaPay payment webhook (SINGAPAY_MODE=mock)
```bash
curl -X POST http://localhost:3000/callback/singapay \
  -H "Content-Type: application/json" \
  -H "X-Signature: <hmac-sha256>" \
  -d '{
    "status": 200,
    "success": true,
    "data": {
      "transaction": {
        "reff_no": "INV-20240427-X9Y8Z7W6",
        "status": "paid",
        "amount": {"value": "150000.00", "currency": "IDR"},
        "processed_timestamp": "27 Apr 2024 10:30:00"
      }
    }
  }'
```

---

## Kustomisasi

- **Tambah prefix** → tambahkan di `.env` dan `config/index.js`, update `PREFIX_GATEWAY_MAP` di `prefix.service.js`
- **Tambah gateway** → buat file baru di `routes/callback/`, daftarkan di `routes/callback/index.js`
- **Integrasi database** → implementasikan di bagian `// TODO:` pada setiap callback route
