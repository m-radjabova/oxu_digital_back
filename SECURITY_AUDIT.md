# OXU Digital xavfsizlik auditi — dastlabki bosqich

Ushbu hujjat yakuniy audit yoki OWASP ASVS sertifikati emas. Manba kodning tanlab tekshirilgan qismlariga asoslanadi; barcha endpointlarda ownership va barcha modellar chuqur tekshirilmagan. Production konfiguratsiya va ma'lumotlar bazasi tekshirilmagan.

## Arxitektura

Express/Mongoose backend; React/Vite frontend; rollar: admin, teacher, student, department_head. JWT 12 soatga imzolanadi, HttpOnly cookie orqali uzatiladi, Bearer ham ichki Telegram boti uchun mavjud. HTTP va Socket.IO JWT va tokenVersion tekshiradi. Refresh token, sessiya modeli, MFA va logout-all endpointi mavjud emas. Parollar bcrypt bilan hash qilinadi; mavjud hashlarni Argon2id ga xavfsiz ko'chirish hali bajarilmagan. Frontend Axios emas, mavjud fetch wrapperdan foydalanadi. Vite buildda source map sozlanmagan; deploymentdagi natija tekshirilmagan.

## Xavflar va holati

- **High — sessiyalar:** `controllers/authController.js`, `utils/authCookie.js`: 12 soatlik token, serverdagi alohida sessiya/refresh rotation va replay detection yo'q; logout faqat cookie o'chiradi, ko'chirilgan token muddatigacha amal qiladi. Individual revocation, qisqa access token, rotation, family va concurrency testlari zarur.
- **High — MFA:** admin hisoblar uchun MFA mavjud emas. Tiklash va ro'yxatdan o'tkazish jarayonlari ishlab chiqilishi zarur.
- **High — credentialed cross-site cookie:** `utils/authCookie.js`, frontend `src/lib/api.ts`: production SameSite=None talab qiladi, brauzer third-party cookie cheklovi sessiyani buzishi mumkin. Same-site API/BFF va deploy konfiguratsiyasini tekshirish zarur.
- **High — rate limiting:** `app.js`, `routes/authRoutes.js`: in-memory limiter har bir server jarayonida alohida; Redis-backed umumiy limit va monitoring mavjud emas.
- **High — authorization auditi:** barcha endpointlardagi object-level huquqlar hali to'liq tekshirilmagan. `routes/articleRoutes.js`, `routes/openLessonRoutes.js` va `routes/departmentHeadRoutes.js` da ko'rilgan ayrim yo'llar owner/kafedra filtridan foydalanadi; bu butun API himoyalanganini isbotlamaydi.
- **High — parol almashishi:** ilgari `controllers/authController.js` va `controllers/userController.js` parol o'zgarganda tokenlarni bekor qilmas edi. Tuzatildi: tokenVersion yangilanadi va socketlar uziladi; foydalanuvchi qayta kiradi. Mavjud reset yo'li ham tokenVersion oshiradi.
- **Medium — CSRF:** `middleware/csrfOrigin.js` cookie bilan xavfli so'rovlar uchun Origin allowlistni tekshiradi, productionda localhost allowlistdan chiqarildi. CSRF token yo'q; proxy va real brauzer bilan integratsion sinov kerak. `FRONTEND_URL` barcha ruxsat etilgan frontend originlarni aniq ko'rsatishi kerak.
- **Medium — JWT:** HTTP va socket tekshiruvida HS256 cheklovi qo'shildi; issuer/audience va maxsus token turlari hali mavjud emas. Telegram bot ichki Bearer integratsiyasi migratsiyada hisobga olinishi kerak.
- **Medium — NoSQL/validation:** endpointlar qo'lda validatsiyalangan, umumiy sxema va in'eksiya auditi tugallanmagan. `controllers/lessonController.js` dagi admin filtrlari va boshqa query yo'llari chuqur tekshirilishi zarur.
- **Medium — fayllar:** `routes/articleRoutes.js` va `routes/openLessonRoutes.js` hajm, PDF va ownership tekshiruvlariga ega; zararli PDF/antivirus, storage policy va barcha yuklash/chiqarish oqimlari to'liq audit qilinmagan.
- **Medium — error/log:** `middleware/errorHandler.js` validation error xabarlarini qaytaradi va ayrim xatolarni loglaydi; maxfiy ma'lumotlarni chiqarish ehtimoli, request ID va structured audit loglari hali tekshirilishi/amalga oshirilishi zarur.
- **Medium — platforma:** TLS, MongoDB huquqlari/network, backup/restore, Vercel security headers/CSP, secret tarixi, dependency vulnerability scanning va CI/CD tashqi muhitga bog'liq, tekshirilmagan.
- **Low — frontend:** tekshirilgan `src` qidiruvida `dangerouslySetInnerHTML` topilmadi; bu barcha XSS yo'llari yo'qligini kafolatlamaydi. Eski localStorage tokenlari tozalanadi; Telegram ID va UI sozlamalari storage'da qoladi.

## Keyingi bosqichlar

1. To'liq route/model jadvali va salbiy ownership testlari; validation, fayl va xato javoblarini tekshirish.
2. Sessiya modeli va migration rejasini tuzish: hash qilingan refresh token, atomik rotation/replay, logout current/all, TTL, qisqa access, socket qayta autentifikatsiya. Replica set mavjudligini avval tekshirish. Mavjud bcrypt hashlarni login vaqtida Argon2id ga bosqichma-bosqich o'tkazish.
3. Admin MFA enrollment, recovery va enforcement; operatsion tiklash tartibi.
4. Same-site API/BFF va CSRF, Redis limiter, structured audit logging, security headers, deployment va dependency tekshiruvlari.
5. Talab qilingan barcha security integratsion testlari, productionga o'xshash muhit va real browser tekshiruvi.

Production DB migration, secret rotation va deployment ushbu bosqichda bajarilmadi. `FRONTEND_URL`, `NODE_ENV`, `TRUST_PROXY`, `JWT_SECRET`, `MONGODB_URI` va frontend `VITE_API_ORIGIN` ning haqiqiy deployment qiymatlari operator tomonidan tekshirilishi kerak. Secret qiymatlari hujjatga kiritilmaydi.
