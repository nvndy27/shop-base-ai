# Quyết định và tiến độ

> Baseline hiện hành: REQUIREMENTS CSDL, roadmap C0–C6. Các mục D001–D037 và tiến độ marketplace bên dưới là lịch sử, không tự bổ sung phạm vi vào sales. Đổi phạm vi xem D039, nền sales D040, đồng bộ tài liệu/quy tắc D041 cuối file. Không coi kết quả kiểm thử cũ là đã chạy lại ở ngày hiện tại.

## Quyết định ban đầu

| ID | Quyết định | Trạng thái |
|---|---|---|
| D001 | Đặc tả sàn nhiều shop, người mua có thể đồng thời bán | Baseline đề xuất theo yêu cầu |
| D002 | Supabase là dữ liệu/Auth/Storage; Elastic search; mô hình caption người dùng | Theo yêu cầu |
| D003 | Phong cách kem/san hô/serif, điều chỉnh cho commerce và contrast | Theo reference, token cụ thể đề xuất |
| D004 | Google OAuth + phone OTP | Diễn giải “Gmail/SĐT”; xác minh lại nếu cần giới hạn Gmail |
| D005 | Modular monolith + worker, stack TypeScript/Next.js | Đã kiểm kê: repo chỉ có docs; bootstrap BFF backend theo đề xuất, worker chưa triển khai |
| D006 | Caption bản nháp có seller duyệt; không bịa thuộc tính | Bất biến an toàn |
| D007 | COD/sandbox trước; chưa triển khai ví/escrow/payout thật | Giới hạn MVP đề xuất |

## Chưa chốt

Tên/brand; repository hiện có; provider SMS và khả năng deliver tại Việt Nam; endpoint/runtime/schema/license mô hình; provider payment/settlement; vận chuyển và phí; chính sách kiểm duyệt/đổi trả/hủy; thông tin xác minh shop; hosting/gói tài nguyên; retention và nghĩa vụ theo thị trường; ngân sách/quota; quy mô tải mong muốn.

Không cần chặn M0 để hỏi tất cả. Tới milestone phụ thuộc mới xác minh điểm cần thiết; tiếp tục phần độc lập. Không tự chọn dịch vụ trả phí hoặc xuất dữ liệu thật để giải quyết thiếu thông tin.

## Tiến độ thực

- Đã tạo bộ đặc tả Markdown.
- Đã có source backend API-only, migration M1, contracts và test; không sửa/tạo giao diện.
- M0/M1: một phần backend đã triển khai; schema M1 đã áp dụng lên Supabase và kiểm tra SQL permissions thật sau xác nhận riêng. Auth/PostgREST ứng dụng chưa nghiệm thu; M2–M7 chưa triển khai, chưa deploy ứng dụng.
- Kiểm kê `.git` ngày 01/10/2026: thư mục không chứa repository Git hợp lệ; chưa thể dùng git status/diff, không init/commit/push.

## D008 — Bootstrap backend (01/10/2026)

- Bối cảnh: repository chỉ có đặc tả, không có package manager hoặc source đang chạy.
- Quyết định triển khai: Next.js 16.3.8, React 19.3.0 (phụ thuộc Next, không có UI), Supabase JS 2.117.2, Zod 4.6.5, TypeScript 7.0.2, Vitest 5.0.3, pnpm 12.8.1; pin qua lockfile. Phiên bản và Node engines đã truy vấn npm registry khi bootstrap, không suy đoán từ bộ nhớ.
- Phạm vi: M0 nền backend + M1 identity/permissions. Không tự triển khai toàn sàn hoặc đổi provider sang Auth0. Worker/Elastic/caption/payments để milestone sau.
- Kiểm chứng: typecheck, unit, SQL/API integration, production build; chi tiết tại BACKEND_VERIFICATION.

## D009 — Phiên và hợp đồng frontend (01/10/2026)

- Lát cắt backend chỉ nhận bearer token; Auth xác minh qua `getUser`, query/RPC sử dụng JWT cùng actor. Không nhận cookie, không dùng service-role, không copy token vào localStorage.
- Google/phone vẫn dùng SDK theo API baseline. Redirect/PKCE, token storage/refresh/logout, SMS provider/rate limit cần phối hợp frontend và cấu hình Supabase thật; chưa nghiệm thu.
- Giữ nguyên method/path đã có. DTO M1 trong contracts là chi tiết triển khai của phần đặc tả chưa định nghĩa field; cần frontend review đồng bộ. Không tự thêm `/me/addresses/:id`; PATCH/DELETE mang `id` trong JSON.
- Nếu chuyển sang session cookie/BFF, phải đề xuất thay đổi trước, thêm CSRF/session lifecycle test; hiện không tuyên bố HttpOnly cookie.

## D010 — Phân quyền M1 (01/10/2026)

- Dữ liệu profile/address/shop/membership/user permission ở public schema để PostgREST xử lý JWT user + RLS. Chỉ grant cột cần đọc/sửa; không grant DML trực tiếp cho địa chỉ/shop/membership/role.
- `private` chứa helper và audit; không đưa schema này vào PostgREST exposed schemas. RPC mutation SECURITY DEFINER đặt search_path rỗng, revoke PUBLIC/anon EXECUTE, kiểm actor/trạng thái/quyền tại DB.
- Application atomic tạo shop pending và membership owner. Role catalog chỉ catalog/kho; fulfillment chỉ đơn; owner gồm cả hai. Staff bị revoke không có shop scope.
- Moderator duyệt shop cần permission `shops:moderate` ở bảng tin cậy và JWT AAL2; không duyệt shop của chính mình; state transition + audit cùng transaction. Cấp permission ban đầu qua quy trình quản trị DB tin cậy, không từ metadata hay API người dùng.
- Suspension chặn catalog/kho mới, không xóa quyền scoped với đơn đang thực hiện. Chưa triển khai đơn hoặc transition order ở M1.
- Default address có partial unique index; RPC khóa profile để serialize mutation, thất bại rollback toàn bộ. Chưa chứng minh race đa connection bằng PostgreSQL/Supabase thật.

## D011 — Áp dụng schema M1 lên Supabase được chỉ định (01/10/2026)

- Người dùng chỉ định dự án `rbhqkpjvbnuhhfhwrhdo` (`shopbase`) và xác nhận riêng việc chạy migration trên nhánh main có nhãn Production. Không suy diễn đây là phê duyệt vận hành toàn ứng dụng hoặc chạy milestone khác.
- Preflight chỉ đọc: không có bảng ứng dụng, không user Auth, không xung đột tên RPC/trigger; không có bảng `supabase_migrations.schema_migrations`.
- Áp dụng nguyên văn `202610010001_identity_and_shops.sql` qua SQL Editor; checksum editor trùng source SHA-256 `82b9ab01bd4468b2852f27a39310a02903921a5d39f0dec6182b70ed05a4546f`. Transaction báo Success; không chỉnh migration đã áp dụng.
- Kiểm tra thật bằng `supabase/tests/verify_m1_deployment.sql`: sáu bảng RLS, 10 policies, Auth trigger, default-address partial unique index, fixed search_path, column/internal helper/RPC grants và anon/subjectless deny pass. Probe trong transaction rollback, không tạo fixtures/user hay đổi grants.
- Kiểm tra cục bộ thêm regression test cho verifier: 24 unit + 29 integration; typecheck/build/check pass.
- SQL Editor snippets riêng đã lưu: migration `2c2916f1-743b-4d37-adc5-d848e26755dd`; verifier `6ecfd41c-ed19-4326-abb5-f56036cc0da3`. Không tự tạo/sửa Supabase CLI migration ledger; cần đồng bộ history theo hiện trạng trước khi chuyển CLI, không replay migration cũ.
- Chưa kiểm Auth trigger bằng đăng ký user thật, AAL2 bằng token thật, PostgREST gateway hay A/B real sessions/concurrency. Không tạo fake Auth accounts để thay bằng chứng login; provider/config/frontend lifecycle vẫn là phần chưa nghiệm thu.

## D012 — Nối Auth frontend hiện có (01/10/2026)

- Người dùng yêu cầu nối đăng nhập Google/phone thật, callback, refresh/logout; giữ thiết kế và API. Dùng frontend Vite đang có, không đổi stack/provider hoặc gom lockfile vào backend workspace.
- Supabase SDK 2.117.2; PKCE, callback fixed, AuthProvider, SDK sessionStorage/auto-refresh, bearer relative API qua dev proxy. Không localStorage, không tuyên bố HttpOnly; sessionStorage JS-readable cần XSS hardening trước public. Giữ D009 bearer/no-cookie và kiểm active user/RLS ở backend.
- Bỏ mô phỏng thành công ở login/profile/logout/địa chỉ; chức năng identity-link/device listing chưa có được thể hiện rõ không hỗ trợ. Không tự thêm password/email login hoặc chạy milestone khác.
- Sửa riêng URL env từ dashboard sang API endpoint sau approval; không thay key. Config chỉ cho publishable/anon, không expose server secret; Auth settings HTTP 200 nhưng Google/Phone disabled. Backend được khởi động cục bộ; proxy 401 không phiên và deny Origin lạ 403 đã kiểm.
- Sau xác nhận riêng của người dùng ngày 01/10/2026, đã lưu `http://localhost:5175/auth/callback` vào redirect allowlist main Production; dashboard hiển thị đúng URL, Total URLs: 1. Giữ Site URL, không bật provider. Client ID/Secret Google và SMS credential cần nhập trực tiếp dashboard, không gửi vào chat/frontend. Chưa tạo account/gửi SMS, không đổi schema/grants/migration.
- Typecheck, 57 unit + 34 integration, frontend/backend build pass; browser error/guard/callback smoke pass. Installed-SDK test dùng transport giả, chưa thay E2E bằng Auth users thật. M1 vẫn một phần; chi tiết và checklist tại AUTH_INTEGRATION.

## D013 — Giao diện tài khoản và hồ sơ xem thử cục bộ (02/10/2026)

- Theo yêu cầu chỉnh Cart/Orders/Profile: box 20–24px, nút 12–14px, bố cục giỏ hàng có tóm tắt riêng, tab và trạng thái đơn hàng rõ hơn, khoảng cách toolbar trang chủ đồng nhất 12px.
- Thêm hồ sơ mẫu `Người dùng thử` ở `/demo/cart`, `/demo/orders`, `/demo/profile`, chỉ đăng ký route trong Vite dev. Không tạo Auth user trên nhánh main Production, không thay AuthProvider/RequireAuth, không tạo session/token giả hoặc gọi API hồ sơ bằng demo identity. Profile thật tiếp tục dùng bearer/API/RLS như D012.
- Demo để xem UI, không phải nghiệm thu Auth hoặc catalog/cart/orders. Thanh toán, trả hàng và thao tác tài khoản không được thực hiện trong bản xem thử. M1 và các milestone khác giữ trạng thái hiện tại.
- Kiểm chứng: frontend build/lint pass (còn warning có sẵn); 57 unit tests pass. Browser desktop/mobile 390px không tràn ngang ở ba trang xem thử; tab đơn hàng lọc đúng, toolbar trang chủ có hai khoảng cách 12px; `/profile` không phiên vẫn chuyển `/auth`. Bundle production không chứa route hoặc identity demo. Chưa tạo tài khoản Auth thật hay kiểm API hồ sơ bằng phiên thật trong nhiệm vụ này.

## D014 — Email OTP, Cài đặt và SĐT trước mua hàng (02/10/2026)

- Chủ dự án yêu cầu đăng ký bằng mã tới Gmail, chỉ cần thêm SĐT khi mua hàng, thay “Xem thử” bằng “Cài đặt”. Bổ sung email OTP bên cạnh Google/phone theo D004; Supabase và stack giữ nguyên.
- Email dùng SDK gửi/xác minh OTP, không password hoặc admin auto-confirm. Liên kết SĐT dùng updateUser + phone_change, giữ actor/email; không đăng nhập lại qua SMS để tránh đổi tài khoản.
- Kiểm điều kiện mua tại server qua `/me/purchase-eligibility`: profile active + phone/phone_confirmed_at từ Auth.getUser, không metadata/payload. Thêm test deny email-only, anonymous, banned và metadata giả; allow SĐT thật theo Auth fixture. Endpoint đặt hàng/kho/giá chưa triển khai; server check này không hoàn thành M3.
- Cloud email templates/SMTP/SMS và tài khoản thật chưa cấu hình/tạo: cần Gmail và môi trường được người dùng chỉ định. Không tạo email giả hoặc sửa nhánh Production để thay nghiệm thu.
- Typecheck, 69 unit + 37 integration/SDK, frontend/backend build pass; lint còn warning có sẵn. M1 vẫn một phần, chưa E2E SMTP/SMS/Auth thật. Chi tiết cấu hình: AUTH_INTEGRATION.

## D015 — Lựa chọn giao diện sáng/tối (02/10/2026)

- Thêm Sáng, Tối và Theo hệ thống tại Cài đặt, dùng được khi chưa đăng nhập. Lựa chọn áp dụng toàn frontend, lưu riêng trong localStorage trên thiết bị; không lưu token hoặc thay đổi tài khoản.
- Mặc định theo hệ thống, phản ứng khi thiết bị đổi chế độ và đồng bộ lựa chọn giữa các tab. Storage bị chặn vẫn đổi giao diện trong phiên hiện tại; giá trị không hợp lệ trở về mặc định.
- Bổ sung bảng màu tối, màu chữ trên nút và trạng thái để giữ khả năng đọc; lựa chọn dùng radio bàn phím và xuống một cột trên điện thoại.
- Kiểm chứng: frontend build/lint, test lựa chọn/lưu trữ/đồng bộ; browser xác nhận sáng/tối, giữ lựa chọn sau reload và không tràn ngang tại 390px. Lint còn ba warning có sẵn; không thay schema hoặc cấu hình cloud.

## D016 — Tách đăng ký/đăng nhập và nhớ thiết bị (02/10/2026)

- Chủ dự án yêu cầu hai box riêng, mặc định Đăng ký; tài khoản có sẵn chọn Đăng nhập. Email/SMS đăng nhập gửi `shouldCreateUser: false`, đăng ký gửi `true`; Google vẫn là luồng OAuth thống nhất, không kiểm tồn tại account bằng client.
- Theo ủy quyền nhớ đăng nhập, thay quyết định storage tab-scoped trong D009/D012 bằng localStorage SDK-managed, giữ bearer/PKCE/refresh/getUser/backend authz. Không đổi sang cookie/BFF hoặc provider khác. Chuyển khóa SDK cũ một lần và ngăn tab cũ phục hồi cache sau logout.
- Đây là phiên JS-readable, không HttpOnly và không gắn phần cứng; nhớ cùng origin/profile trình duyệt khi storage/phiên còn hợp lệ. Không thay thời hạn/giới hạn phiên ở cloud. Đăng xuất vẫn gọi SDK thu hồi refresh token; server kiểm quyền như trước.
- Kiểm chứng: 44 tests Auth unit/installed-SDK pass; frontend build/lint không lỗi, còn warning có sẵn. Chưa login/refresh/logout bằng account cloud thật vì SMTP/provider chưa nghiệm thu.

## D017 — Trang chủ hai cột và điều hướng icon trên điện thoại (02/10/2026)

- Sửa lưới sản phẩm/skeleton trên trang chủ thành hai cột dưới 640px; selector riêng thắng quy tắc grid chung đang ép một cột, không đổi grid của các trang khác. Điều chỉnh khoảng cách, chữ và giá cho card hẹp.
- Thanh điều hướng dùng SVG home/shop/cart/orders/user/settings; màn hình nhỏ chỉ hiện icon với tên truy cập được, mục đang chọn và vùng bấm 44px. Logo rút thành SB dưới 480px để giữ một dòng. Icon shop dẫn tới danh sách sản phẩm hiện có, không tạo shop/dashboard giả.
- Browser đo ở 390px và 320px: hai cột sản phẩm, sáu icon cùng một hàng và không tràn ngang. Build/typecheck pass; lint còn ba warning có sẵn. Catalog vẫn dữ liệu mẫu như trước.

## D018 — Shop trong Tài khoản và lựa chọn đăng ký (02/10/2026)

- Theo yêu cầu chủ dự án: bỏ icon Shop ở header và nút Giỏ hàng/Tài khoản cạnh ô tìm kiếm; vẫn giữ năm mục điều hướng chính và lưới mobile hai cột.
- Đăng ký có Người dùng / Người bán, mặc định Người dùng. Ý định người bán chỉ hướng đến mục Shop của bạn sau xác minh OTP/OAuth, không tự cấp role hoặc dùng user_metadata làm quyền. Người bán vẫn có chức năng mua sắm; người dùng có thể đăng ký shop sau.
- Mục Shop của bạn trong Profile dùng API thật: thêm GET `/me/shops` qua active profile + membership actor + RLS; POST đăng ký dùng RPC M1 hiện có, trả pending và chờ duyệt. Không thay migration/grants/RLS hoặc triển khai catalog/dashboard seller thuộc M2.
- Typecheck, 74 unit + 39 integration/SDK, hai build pass; lint còn warning có sẵn. Test SQL deny anonymous/banned/cross-user/revoked membership, allow shop chính chủ và pending. Chưa nghiệm thu bằng Auth account thật/cloud PostgREST.

## D019 — Thanh điều hướng cố định và bóng sản phẩm (02/10/2026)

- Giữ header ở đầu viewport bằng sticky, nền đặc và z-index dưới modal. Root tăng theo toàn bộ nội dung thay vì cố định 100% chiều cao để thanh không biến mất khi cuộn quá một màn hình; anchor có khoảng trống tránh bị header che.
- Bóng card khi hover/focus dùng xanh trời pha tím nhẹ, có bảng màu sáng/tối. Loại bỏ shadow hover trùng ở Home để component dùng một nguồn, giữ nâng nhẹ và tôn trọng reduced-motion.
- Kiểm chứng browser: header top bằng 0 khi cuộn sâu trên desktop và mobile 390px; hover nhận đúng hai lớp bóng màu và nâng 4px. Frontend build pass, lint còn ba warning có sẵn.

## D020 — Dataset mạng để bắt đầu catalog/cart/order (02/10/2026)

- Chủ dự án ưu tiên năm phần catalog/search/cart/order/seller và muốn dữ liệu mạng để demo trước. Chọn snapshot DummyJSON thay sản phẩm viết tay và ảnh phong cảnh; không nhập dữ liệu người mua thật.
- 32 sản phẩm / 14 danh mục / 3 shop giả lập / 3 giỏ / 3 đơn tổng hợp chia theo shop, giá VND minh họa. Nguồn/thời điểm/hash/điều chỉnh trong snapshot, importer validate trước ghi. Đơn được tạo từ dòng giỏ nguồn, không nói đó là lịch sử mua thật.
- Home/ProductDetail dùng chung dữ liệu. Giỏ/đơn mẫu chỉ đi vào route demo; tài khoản thật chưa có API M3 thì không gán fixture của người khác. Search chỉ lọc dataset, không thay Elasticsearch như nghiệm thu tích hợp.
- Không sửa migration/cấu hình cloud/ghi dữ liệu thật. M2 mới chuẩn bị dataset; backend catalog/search/cart/order/seller tiếp tục theo lát cắt ở DEMO_COMMERCE_DATA, M2/M3 chưa hoàn thành.

## D021 — Giao diện catalog không có nhãn demo (02/10/2026)

- Theo yêu cầu chủ dự án, bỏ các banner demo, nhãn ảnh minh họa và chữ mẫu trong catalog; tên shop hiển thị bỏ hậu tố Demo. Căn danh mục/tìm kiếm/lưới cùng mép, bộ lọc bo góc và co giãn trên di động.
- Dataset vẫn giữ nguồn/provenance trong tài liệu và snapshot; đây là thay đổi trình bày, không đánh dấu M2/M3 hoàn thành hoặc bật thao tác giao dịch chưa tích hợp.

## D022 — Bố cục trang chi tiết sản phẩm (02/10/2026)

- Máy tính: giới hạn khung ảnh chính 460px ở trái, thông tin và gallery chọn ảnh bên phải. Mô tả và đánh giá nằm trong các khối bên dưới hai cột.
- Dưới 760px xếp dọc, ảnh chính tối đa 360px, thumbnail hai cột; giữ chọn ảnh và trạng thái rỗng đánh giá, không tạo đánh giá giả.

## D023 — Gợi ý tìm kiếm trong catalog hiện tại (02/10/2026)

- Home có autocomplete từ tên sản phẩm/danh mục hiện có, hỗ trợ không dấu, tối đa sáu gợi ý, chọn bằng chuột/chạm hoặc phím lên/xuống/Enter; Escape đóng danh sách. Gợi ý theo danh mục đang lọc, không thêm mục không tồn tại.
- Vẫn là tìm kiếm snapshot phía frontend, chưa tích hợp Elasticsearch hoặc API search M2.

## D024 — Tải catalog Amazon cho bài tìm kiếm (02/10/2026)

- Chủ dự án xác nhận đây là đồ án chưa có người dùng và yêu cầu tải dataset lớn. Đã lưu cục bộ 20.000 metadata sản phẩm, 4.000/nhóm từ năm nhóm Amazon Reviews 2023; nguồn/hash và giới hạn tại AMAZON_CATALOG_DATA.
- Không tải review/user/file ảnh; giữ giá USD lịch sử hoặc null, không giả tồn kho/quyền shop. File lớn ngoài bundle frontend và được gitignore.
- Chưa import Supabase/Elasticsearch hoặc thay UI; không nâng trạng thái M2/M3.

## D025 — Nhập catalog vào Elasticsearch local; chuẩn bị Supabase (02/10/2026)

- Theo yêu cầu nhập dataset vào Docker/Supabase, đã chạy Elasticsearch 9.5.4 local qua Compose, TLS/auth bật và loopback-only. Đã nhập và smoke-check 20.000 sản phẩm. Không đưa credential lên browser.
- Supabase mới chuẩn bị migration schema catalog_import có RLS và SQL transaction riêng; full import + reimport được kiểm PGlite, quyền allow/deny và constraint được test. Chưa apply cloud vì phải chọn môi trường đích; project main trước đây là Production.
- Đây là nguồn dataset học thuật tách saleable catalog, không gán owner/shop/kho/VND hoặc nghiệm thu M2. Trạng thái và lệnh tại CATALOG_IMPORT_SETUP.

## D026 — Hoàn tất nhập catalog lên Supabase cloud (03/10/2026)

- Chủ dự án yêu cầu “kiểm thử và nhập lên supabase” và xác nhận tiếp tục. Đã áp dụng migration catalog riêng một lần trên shopbase main và nhập 20.000 metadata nguồn Amazon, mỗi nhóm 4.000.
- Cloud đã kiểm count/price count, RLS hai bảng, deny SELECT anon/authenticated, allow SELECT service_role và deny quyền ghi service_role bằng scripts/verify-amazon-supabase.sql. Bảng kèm index 27 MB, toàn database 38 MB lúc kiểm.
- Giữ dataset_key/hash và upsert theo ASIN để phục hồi khi ngắt; chưa nối frontend/search API hoặc biến fixture thành hàng có kho/giá bán VND. Migration history cloud vẫn cần đồng bộ trước khi dùng db push; không replay M1/catalog.

## D027 — Nối catalog nguồn với API và Elasticsearch (03/10/2026)

- Theo yêu cầu nối API/Elastic, đã thêm hai RPC public giới hạn projection của dataset Amazon cố định; giữ RLS/deny bảng nguồn và không dùng Supabase secret. Migration mới đã áp dụng cloud một lần.
- Next.js trả danh sách/chi tiết Supabase, tìm kiếm/gợi ý/sort bằng Elastic rồi hydrate ASIN theo thứ tự từ PostgreSQL. Browser chỉ gọi BFF; key Elastic riêng read-only và CA xác minh ở server.
- Home chuyển khỏi DummyJSON, có phân trang/loading/error/retry và autocomplete 250 ms. Chi tiết dùng ASIN/ảnh/features/giá USD hoặc null; không giả SKU/kho/mua thành công.
- Kiểm thực qua API và Vite: 20.000 sản phẩm, năm danh mục, kitchen 839, điện tử/dien tu 4.000, gợi ý sáu, giá sort/pagination/bounds đạt; 122 tests và hai build đạt. Chưa deploy, chưa có đồng bộ outbox. Hợp đồng/chạy/giới hạn tại CATALOG_API.

## D028 — Thu gọn tên sản phẩm và chỉ hiện sản phẩm có giá (03/10/2026)

- Chủ dự án yêu cầu tên nhỏ hơn và lọc bỏ sản phẩm không có giá. Thẻ dùng chữ sans-serif 16px desktop/14px mobile, hai dòng cùng chiều cao; tiêu đề chi tiết 20–26px.
- Migration mới thay projection RPC để chỉ trả giá > 0, cả chi tiết và category count; Elastic range filter áp dụng search/sort/suggestions. Giữ nguồn nhập, không xóa dữ liệu thiếu giá.
- Cloud đã apply; kiểm API qua Vite xác nhận tổng 7.803, không có giá null trong danh sách/search, phân trang/sort/gợi ý/bounds đạt. Typecheck, bốn test catalog và frontend build đạt.

## D029 — Quay lại kết quả và đặt lại Trang chủ (03/10/2026)

- Từ khóa, danh mục, sắp xếp và vị trí phân trang catalog chuyển sang URL; lịch sử cursor đi cùng navigation state. Thẻ sản phẩm truyền đường về để nút mũi tên trên chi tiết khôi phục đúng kết quả, kể cả trong trạng thái tải/lỗi. Mở chi tiết trực tiếp quay về danh sách.
- Link Trang chủ trỏ `/`, xóa tìm kiếm/bộ lọc và đưa về trang đầu; ô tìm kiếm đồng bộ lại khi điều hướng. Back trình duyệt và reload giữ các tham số tìm kiếm.
- Kiểm trên localhost: tìm keyboard, lọc Điện tử, giá tăng dần, trang 2 → chi tiết → quay lại; Trang chủ trở về 7.803 sản phẩm với ô tìm kiếm rỗng. Frontend build và lint các file thay đổi đạt (còn cảnh báo effect/bundle có sẵn). Chưa deploy Vercel.

## D030 — Quay lại trước tìm kiếm và bộ lọc mobile (03/10/2026)

- Kết quả catalog có nút Quay lại trước khi mở sản phẩm. Giữ tối đa 20 màn hình catalog trước trong navigation state; khôi phục tham số và cursor history, không quay nhầm vào chi tiết. URL mở trực tiếp có đường về danh sách ban đầu.
- Danh mục/Sắp xếp dùng hai cột bằng nhau, label phía trên; mobile đặt số kết quả bên dưới để hai ô 44px luôn cùng hàng. Kiểm browser 320px/360px: cùng width/height/top, không tràn ngang; tìm kiếm rồi Quay lại khôi phục ô rỗng và 7.803 sản phẩm. Frontend build/lint đạt với cảnh báo effect/bundle cũ. Chưa deploy.

## D031 — Menu lọc đồng nhất và mũi tên có khoảng đệm (03/10/2026)

- Thay select native ở Home bằng CatalogSelect: menu bo góc, hàng lựa chọn tối thiểu 44px, dấu tích, màu theo theme; mũi tên cách mép phải khoảng 13px mobile/15px desktop. Hai ô vẫn bằng nhau và menu neo trong màn hình hẹp.
- Có listbox/combobox ARIA, chọn bằng Arrow/Enter, đóng Escape/Tab/click ngoài. Build và lint đạt (cảnh báo effect cũ); browser kiểm chọn danh mục và sort bằng bàn phím, kích thước/menu mobile. API local bị dừng trong lúc kiểm đã khởi động lại; không thay backend hay deploy.

## D032 — Luồng course marketplace và COD, caption để sau (03/10/2026)

- Chủ dự án yêu cầu tự làm phần có thể làm, không thanh toán thực tế; caption sau. Giữ catalog Amazon riêng và thêm schema commerce cho sản phẩm shop/SKU/kho/giỏ/quote/đơn snapshot nhiều shop, COD phí giao hàng 0đ. Giữ yêu cầu SĐT đã xác minh, không login giả/cấp role qua metadata.
- Mutation qua JWT user/RPC quyền server, kho/tiền transaction, idempotency và version; COD pending chưa xác nhận 7 ngày expire, confirmed cần seller xử lý. Shop suspended không bán mới, giữ quyền xử lý đơn cũ. Kiểm duyệt dùng permission shops:moderate + AAL2 và audit.
- Outbox versioned riêng, worker có lease/retry; tombstone không physical delete. Elastic local có index và khóa đọc/ghi riêng; real stale-event/tombstone check đạt. Upload decode/re-encode ảnh, bỏ EXIF, Storage chỉ server ghi; secret cần file riêng chưa cấu hình.
- Đã viết frontend tích hợp marketplace/chi tiết/giỏ/đơn/checkout/seller/địa chỉ/moderation, mock cũ chỉ còn route demo dev. Hai migration mới chưa apply cloud main Production: cần quyền riêng cho bước đó; không seed fixture Auth users lên cloud. Chi tiết/code/checks/giới hạn tại COURSE_COMMERCE. Không tuyên bố M1/M2/M3 hoặc E2E cloud hoàn tất.

## D033 — Ngôn ngữ catalog và quy đổi giá hiển thị (03/10/2026)

- Chủ dự án yêu cầu Tiếng Việt/English trong Cài đặt; chọn mô hình dịch miễn phí trên máy. Lưu lựa chọn trên trình duyệt, đổi nhãn Cài đặt/điều hướng/catalog/chi tiết; các màn nghiệp vụ khác chưa dịch toàn bộ.
- Dùng VietAI/envit5-translation, chạy CPU CTranslate2 int8 để tạo sẵn tên Việt cho sản phẩm có giá. Giữ thương hiệu khớp metadata/mã/thông số nhận diện được từ nguồn, giữ tên gốc ở chi tiết. File bản dịch riêng kiểm khớp ASIN/tên hiện tại; không sửa dữ liệu Supabase/Elastic hoặc giá giao dịch. Tên máy dịch cần rà chất lượng.
- Việt: giá nguồn USD quy đổi tham khảo sang VND bằng tỷ giá ExchangeRate-API cập nhật mỗi ngày; Anh: giá USD/tên nguồn. Cache 24 giờ, validate timestamp/tỷ giá và số an toàn, lỗi về USD; liên kết nguồn ở chân trang, bỏ dòng tỷ giá/ngày cập nhật theo yêu cầu giao diện. Giá VND của shop/đơn không đổi theo lựa chọn hiển thị.
- Gợi ý tên dịch giữ query tiếng Anh để tương thích Elastic; chưa index tìm từ khóa trên tên Việt, chưa dịch mô tả/review. Setup, hợp đồng và lệnh kiểm tại CATALOG_API. Đã tạo 7.803 hàng tên (7.641 khác nguồn, 162 giữ nguyên), kiểm hash/ASIN/mã/thông số/thương hiệu khớp metadata và API local; typecheck, 148 test qua các lượt liên quan và hai build đạt. Không deploy hoặc apply migration cloud trong lần này.

## Mẫu ADR

ID/date; bối cảnh; quyết định; phương án xem xét; tác động; ai xác nhận; file/migration; kiểm chứng; cách thay đổi an toàn. Không ghi secret hoặc PII.

## Mẫu bàn giao phiên

Nhiệm vụ và milestone; file thay đổi; tiêu chí đạt/chưa đạt; checks thực chạy; blocker; rủi ro; việc tiếp theo. Giữ log ngắn theo kết quả, tránh nhật ký mọi lệnh terminal.


## D034 — Khôi phục phiên và giao diện OTP rõ ràng (03/10/2026)

- Theo phản ánh lỗi giới hạn lúc xác nhận OTP, chặn request trùng, gộp restore đồng thời và thử khôi phục phiên đã xác minh trước khi báo lỗi xác nhận. Không giả lập phiên, bỏ Auth.getUser hay nới quota cloud.
- 429 giữ mã hiện tại và có thời gian chờ; cooldown gửi mã tồn tại giữa reload/tab chỉ bằng timestamp. Phân biệt giới hạn gửi email và lỗi xác nhận.
- Tách nút xác nhận/gửi lại/đổi địa chỉ thành các vùng rõ ràng, scoping CSS auth. 50 tests liên quan và frontend build/lint đạt, browser fixture/mobile đạt; chưa nghiệm thu email thật trong lượt sửa này.


## D035 — Confirm email hoàn tất phiên trên frontend (03/10/2026)

- Sửa Email signInWithOtp truyền emailRedirectTo `/auth/callback` theo origin hiện tại; giữ PKCE cho link mới.
- Root route xử lý Auth return thay vì bỏ qua link Confirm khi về trang chủ. Link email cũ chỉ nhận fragment signup/magiclink bearer, kiểm Auth.getUser/email_confirmed_at trước lưu SDK session và đối chiếu user ID; không token query, recovery hoặc cấp quyền bằng payload.
- Callback xóa thông tin xác thực khỏi URL và không log/echo. SDK giữ phiên trên cùng browser/origin; 66 tests liên quan/typecheck/frontend build đạt và browser error-return smoke đạt. Thử gửi link thật một lần qua frontend bị quota email Supabase chặn; chưa nghiệm thu email thật end-to-end. Không thay cloud config/deploy hoặc bỏ giới hạn server.

## D036 — Chat M5 lát cắt 1: schema, quyền dẫn xuất và API tin nhắn (05/10/2026)

- Bối cảnh: chủ dự án yêu cầu bắt đầu M5. Ba quyết định đã chốt: một luồng cho mỗi cặp (người mua, shop); chia M5 thành ba lát cắt kiểm được; chặn gửi mới nhưng giữ lịch sử đọc được. Lát cắt 1 chỉ gồm tin nhắn văn bản.
- Quyết định schema `chat`: `conversations` (unique theo buyer_id, shop_id; `context_product_id`/`context_order_id` nullable), `messages` (kind chỉ 'text', body 1–2000 ký tự sau trim, `seq` identity để phân trang và đọc tuần tự, unique theo conversation_id/sender_id/client_message_id), `conversation_members` chỉ lưu con trỏ đọc `last_read_seq`.
- Quyền thành viên **dẫn xuất**, không vật chất hóa: là thành viên khi là buyer của luồng hoặc là thành viên shop đang hoạt động có quyền `orders:read`. Phương án dùng bảng thành viên + trigger đồng bộ đã bị loại vì có thể lệch trạng thái; cách dẫn xuất khiến việc thu hồi `shop_members.active` cắt đọc/ghi ngay trong cùng transaction.
- Không cấp quyền cột `conversations.buyer_id` và `messages.sender_id` cho `authenticated`, nên seller không thể đọc user id của người mua qua PostgREST. DTO trả `mine` (tự tính ở server) và `counterpart_name`. Output Zod dùng `strictObject` để lộ field lạ phải fail (503) thay vì bị loại âm thầm.
- Chỉ `public.chat(p_op, p_input)` là đường ghi; không có policy insert/update/delete và không cấp DML trên bảng. `private.can_post_conversation` là điểm mở rộng cho chặn (block) và tệp đính kèm ở lát cắt sau; gửi bị chặn khi shop không còn `active`/`suspended` nhưng lịch sử vẫn đọc được.
- API BFF: `GET/POST /api/v1/chat/conversations`, `GET /api/v1/chat/conversations/{id}`, `POST .../{id}/messages`, `POST .../{id}/read`; mọi route đều yêu cầu bearer token và đi bằng JWT người dùng để RLS có hiệu lực. `client_message_id` bắt buộc để gửi lại không nhân bản tin nhắn.
- Frontend: viết lại `Chat.jsx` vốn còn dữ liệu giả và thiếu import `useEffect`/`useRef` (trang crash khi mở). Trang nối API thật, sửa tên class CSS, thêm nút "Chat với người bán" ở chi tiết sản phẩm trỏ `/chat?shop=<id>`.
- Kiểm chứng: `tests/integration/chat.test.ts` 11 test (allow/deny thành viên, thu hồi nhân viên, shop đóng, idempotency, con trỏ đọc, phân trang, rò rỉ cột) và `tests/unit/chat.test.ts` 7 test (định tuyến, chặn đổi phạm vi, xác thực, kiểm output). Typecheck, 122 unit, 66 integration và build Next/Vite đều đạt.
- Chưa làm và chưa tuyên bố: chưa áp dụng migration lên Supabase cloud (cần dự án dev riêng và uỷ quyền riêng); chưa có realtime kênh riêng (lát cắt 2), tệp đính kèm/báo cáo/chặn (lát cắt 3); chưa nghiệm thu phiên đăng nhập thật. M5 chưa hoàn tất.
- Thay đổi an toàn: ngừng định tuyến `/api/v1/chat` rồi forward-fix; không xóa `chat.messages` để rollback vì mất lịch sử.

### Sửa sau rà soát (05/10/2026) — D036 vẫn giữ nguyên quyết định, sửa phần triển khai

Người rà soát tìm được 5 lỗi thật; cả 5 đã được kiểm chứng bằng cách tái hiện rồi mới sửa.

1. **Lịch sử chat không tải được.** `createApi` chỉ chấp nhận `/^\/api\/v1\/[A-Za-z0-9/_-]+$/`, nên `?limit=30` bị chặn trước khi gửi request. Guard nay cho phép query string với charset giới hạn (`A-Za-z0-9_.%&+=-`); fragment, khoảng trắng, dấu nháy và URL tuyệt đối vẫn bị từ chối. Test mới khẳng định cả hai chiều.
2. **Vòng lặp reload cấu trúc.** `useCommerceResource` trả object mới mỗi render, `reload` là closure mới, nên `markRead → loadThread → effect` chạy lại liên tục và effect lại setState. Nay `reload` bọc `useCallback` và object trả về bọc `useMemo`; các dependency trong `Chat.jsx` chỉ còn giá trị ổn định.
3. **Đọc bảng trực tiếp vẫn hỏng.** Biểu thức policy được đánh giá bằng quyền của role đang truy vấn, nên `authenticated` cần `EXECUTE` trên `private.is_conversation_member(uuid)`; trước đó hàm này bị revoke khỏi `authenticated` và PostgREST trả `permission denied for function is_conversation_member`. Đã cấp `EXECUTE` cho đúng hàm này (hàm chỉ trả lời "người gọi có phải thành viên không", không lộ dữ liệu). Test cũ chỉ kiểm nhánh **deny** nên pass rỗng vì sai lý do; nay có test **allow** đọc cột được cấp cho cả người mua lẫn người bán, kèm deny cho người ngoài và cho `staff`.
4. **Shop đóng làm người bán mất lịch sử.** `is_conversation_member` dùng `has_shop_permission(..., 'orders:read')` vốn có cổng trạng thái shop, mâu thuẫn với chính quyết định "giữ lịch sử đọc được". Nay thêm `private.is_shop_chat_member(shop_id)`: ánh xạ đúng hàng `orders:read` của ma trận quyền (`owner`, `fulfillment`) nhưng **bỏ cổng trạng thái**. Cổng trạng thái chỉ còn ở `can_post_conversation`. `chat_conversation_list` cũng đổi sang hàm mới, nếu không luồng của shop đóng sẽ biến mất khỏi danh sách. Test cũ chỉ kiểm phía người mua; nay kiểm cả hai phía.
5. **RPC nhận `body` là object.** `->>` trên JSON object trả về dạng text của nó, nên gọi RPC trực tiếp có thể lưu `{"a":1}` thành nội dung tin nhắn. Nay kiểm `jsonb_typeof(p_input -> 'body') = 'string'` trước khi đọc; validate ở BFF không phải là ranh giới bảo mật.

Kiểm chứng: 13 integration + 19 unit cho chat (12 test frontend mới cho đường dẫn/tải/chuyển hội thoại và trạng thái luồng). Tổng 134 unit + 68 integration, typecheck và hai build đạt; oxlint vẫn 9 cảnh báo nền, không phát sinh cảnh báo mới. Mỗi lỗi đều được xác nhận bằng cách tạm bỏ bản sửa và thấy test đỏ đúng thông điệp, rồi khôi phục.

Chưa kiểm chứng: chưa có test render React thật (repo không có môi trường DOM và không tự thêm dependency), nên bản sửa vòng lặp reload được xác nhận bằng dependency ổn định + build/lint chứ chưa bằng test render. Migration vẫn **chưa áp dụng cloud**.

### Sửa race condition chuyển hội thoại (05/10/2026) — D036 vẫn giữ nguyên quyết định

Ba lỗi race còn lại của frontend, đều do state/response không gắn với hội thoại đã phát sinh request:

1. **Phản hồi tải về muộn ghi đè hội thoại mới.** Mở A (tải chậm) rồi chuyển sang B: `loadThread` của A không có gì đánh dấu là đã lỗi thời, nên khi A trả về muộn nó ghi thẳng vào `thread` đang hiển thị B. Nay mọi kết quả async phải qua `stale()`: `aliveRef` (unmount), `loadTokenRef` (chỉ lượt tải mới nhất thắng), `activeIdRef` (hội thoại đang mở). `select()` là **điểm duy nhất** đổi hội thoại, tăng token và abort controller ngay trong sự kiện click, đồng bộ trước khi React render lại; fetch dùng `AbortController` truyền xuống `commerceApi`. `AbortError` là kết quả mong đợi khi chuyển đi, không phải lỗi của luồng.
2. **Kết quả gửi rơi vào khung hội thoại khác.** Gửi ở A rồi chuyển sang B trước khi request xong: `setThread(threadAppended(...))` không kiểm hội thoại nên tin nhắn của A hiện trong khung B; state `draft`/`sending` dùng chung nên lần gửi ở A còn xoá bản nháp đang soạn ở B và khoá ô nhập của B. Nay `drafts`, `sending` và `pendingRef` đều keyed theo `conversation_id`; kết quả gửi chỉ được append khi `activeIdRef.current === cid`; nháp chỉ bị xoá khi nháp hiện tại vẫn đúng đoạn text đã gửi; `busy`/`disabled` chỉ áp cho đúng hội thoại đang gửi.

3. **Một tin hiển thị hai lần khi quay lại hội thoại đang gửi.** Gửi ở A → sang B → quay lại A trước khi phản hồi gửi về: lượt tải lại A đã chứa hàng vừa lưu, rồi phản hồi gửi (cùng `id` server) lại được append, nên bong bóng trùng và React báo trùng key. Đây là trùng ở **UI**; `client_message_id` unique ở DB vẫn chặn hai hàng. Nay `threadPage` và `threadAppended` hợp nhất theo `id` (`mergeUnique`), giữ lần xuất hiện đầu; trả về đúng mảng cũ khi không thêm gì để không gây render thừa. Việc hợp nhất theo `id` cũng khiến giả định "trang cũ không chồng lấn" không còn là điều kiện sống còn.

Giữ nguyên: `pendingKey` tái dùng `client_message_id` khi retry đúng đoạn text cũ, nên thử lại sau khi mất phản hồi không nhân bản tin nhắn và không tự gửi lại mutation; vòng lặp reload không quay lại (dependency vẫn chỉ gồm giá trị ổn định).

Kiểm chứng: `tests/e2e/chat-race.mjs` — harness Playwright chạy trên trình duyệt thật với fixture khai báo ngay trong file (phiên Supabase giả trong localStorage, chặn `**/auth/v1/**` và `**/api/v1/**`, `plan` điều khiển độ trễ từng hội thoại). 7 kịch bản: phản hồi A muộn, gửi ở A rồi chuyển B, phân trang ở A rồi chuyển B, đóng giữa lúc tải, retry sau mất phản hồi, bản nháp ở B sống sót, A→B→A khi đang gửi. Trước khi sửa nhóm race: **2/6** (kịch bản 1, 2, 3, 6 đỏ, đúng triệu chứng); riêng lỗi trùng tin, khi tạm bỏ `mergeUnique`: kịch bản 7 đỏ với **2 bong bóng** và React báo `Encountered two children with the same key ... srv-1`. Sau khi sửa: **7/7**. Kèm `pnpm check` (137 unit + 68 integration + typecheck + build Next) và build Vite đạt; oxlint vẫn 9 cảnh báo nền, không phát sinh cảnh báo mới.

Chưa kiểm chứng: harness cần Vite dev server đang chạy và một trình duyệt thật, **không** nằm trong `pnpm check`; Playwright không phải dependency của dự án nên không đổi `package.json`/lockfile — chạy tay bằng `PLAYWRIGHT_MODULE_PATH` trỏ tới một `node_modules` có Playwright và dùng Chrome hệ thống (`channel: 'chrome'`). Chưa có test render React tự động trong CI. Migration vẫn **chưa áp dụng cloud**; chưa có realtime.

### Chuẩn bị nghiệm thu cloud dev (05/10/2026)

Chủ dự án cho phép thực hiện hướng dev → nghiệm thu JWT thật → realtime sau nghiệm thu. Phiên này không có cấu hình dev/service-role, Docker socket không truy cập được và quyền trình duyệt Supabase bị từ chối; không né chặn hoặc sửa production. Thêm `scripts/verify-chat-dev.mjs`, guard project dev có test và `docs/CHAT_DEV_ACCEPTANCE.md`: tạo fixture riêng, Auth cấp JWT thật, kiểm allow/deny/retry/read/revocation/shop đóng; không log secret và không tự xóa fixture. **Chưa chạy cloud, chưa commit checkpoint và chưa triển khai realtime** vì cổng nghiệm thu chưa đạt.

Kiểm tra cục bộ phiên này: `pnpm check` đạt (141 unit + 68 integration, typecheck và build Next), build Vite đạt với cảnh báo bundle >500 kB. Runner qua `node --check`; chạy thiếu cấu hình trả exit 1 trước khi gọi network/tạo fixture, đúng thiết kế. Harness race hỗ trợ `CHAT_E2E_PROJECT_REF`; chưa chạy lại browser harness trong phiên này.

### Rà chuỗi migration và kết nối môi trường dev (05/10/2026)

Theo ủy quyền tiếp tục, đã rà đủ 7 migration phụ thuộc và thêm `tests/integration/migration-chain.test.ts`: áp dụng theo thứ tự trên database local trống, với Auth/Storage emulation riêng. Thêm `supabase/tests/verify_chat_deployment.sql` không tạo fixture hoặc thay quyền để kiểm deployment sau migration; test xác nhận verifier từ chối khi cột sender_id bị lộ hoặc RLS bị tắt. Không sửa migration cũ hoặc lịch sử cloud.

Đã kiểm lại 7/7 ca browser race bằng fixture khai báo; `pnpm check` sau bổ sung đạt 141 unit + 69 integration, typecheck và build Next; build Vite cũng đạt (cảnh báo bundle >500 kB). Browser fixture không chứng minh JWT cloud.

Trạng thái truy cập mới: CLI Orca và trình duyệt tích hợp hoạt động ngoài sandbox; dashboard Supabase ở trang đăng nhập. Chrome đang chạy nhưng Browser Use không kết nối được vì remote debugging chưa bật. Chưa có cấu hình project dev riêng; đang chờ chủ dự án bật kết nối hoặc đăng nhập trực tiếp. Chưa áp migration cloud, tạo fixture thật, commit checkpoint hoặc triển khai realtime. M5 chưa hoàn tất.


## D037 — Email + mật khẩu để đơn giản hóa login (12/10/2026)

Chủ dự án chọn email + mật khẩu tự đăng ký, giữ Supabase. Trang `/auth` mặc định Đăng nhập, thêm Đăng ký/nhập lại mật khẩu, bỏ các lựa chọn Google/phone/OTP. Dùng SDK signInWithPassword/signUp và vòng đời phiên hiện có; không thêm PHP, dependency, database tài khoản riêng hoặc cấp quyền bằng metadata.

SignUp không có phiên chỉ hiện hướng dẫn xác nhận, không giả thành công; mật khẩu không được lưu vào storage/log. Muốn bỏ email xác nhận cần tắt Confirm Email trên project dev riêng, chưa thay cloud trong lần này. Tài khoản OTP cũ có thể chưa có mật khẩu; chưa thêm UI reset. Server vẫn kiểm actor/RLS và SĐT xác minh trước mua hàng; bỏ SMS checkout cần quyết định riêng, không tự mở quyền.

Kiểm chứng: 75 tests auth/password/SDK/callback/cooldown đạt, typecheck và build Vite đạt; lint hai file thay đổi không báo lỗi/cảnh báo. SDK tests dùng transport/storage fixture, không chứng minh login cloud. Build còn cảnh báo bundle >500 kB. Chưa tạo tài khoản thật, gửi email, sửa cloud, migration hoặc deploy. Thứ tự backend tiếp theo được ghi tại ROADMAP; M1 vẫn chưa hoàn tất.


## D039 — Ưu tiên requirements CSDL và loại caption AI khỏi phạm vi hiện tại (29/10/2026)

Chủ dự án yêu cầu lấy requirements của project csdl làm chuẩn, xây roadmap mới và đề xuất hướng tiếp theo. Baseline được chọn là `csdl-requirements.docx`; giữ nguyên bản sao tại `docs/reference/csdl-requirements.docx` cùng SHA-256 trong `docs/REQUIREMENTS.md`. Bản GR2 dùng đối chiếu, không tự trộn thành yêu cầu mới.

Phạm vi hiện tại là bán hàng nội bộ một công ty, khách độc lập tài khoản, nhiều kho, một kho xuất mỗi đơn, tám bảng nghiệp vụ và KT01–KT28. Caption AI được đưa ra ngoài phạm vi; chat, marketplace mở rộng, payment và vận chuyển dừng ưu tiên, giữ mã cũ. Roadmap C0–C6 thay M0–M7; roadmap cũ được lưu nguyên trạng, không xóa lịch sử hoặc nâng trạng thái nghiệm thu.

Đề xuất kỹ thuật, chưa phải đã triển khai: module riêng trong cùng repo, schema sales, API /api/v1/sales và UI /internal, tái sử dụng stack/components/Auth và mẫu transaction/idempotency/outbox. C0 chốt thiết kế trước migration. Không đổi semantics của commerce tại chỗ, không chuyển dữ liệu, reset DB, sửa migration đã áp dụng hoặc đổi lockfile. Đơn nháp mới không giữ kho; xác nhận trừ tồn và tạo SALE; hủy xác nhận hoàn kho và tạo CANCEL, đúng requirements.

Index khách/đơn nội bộ xung đột quy tắc AGENTS chỉ index công khai. Ghi blocker trước C5, đề xuất index/credentials nội bộ riêng; chưa sửa file hướng dẫn hoặc cho phép index PII. C1–C4 độc lập tiếp tục được. Giới hạn tổng tiền/số lượng và so sánh reason khi retry cần chốt trong C0; không âm thầm bổ sung vào bản requirements gốc.

Tài liệu đã đổi: README, OVERVIEW, FEATURES, ROADMAP; đánh dấu phạm vi cũ trong DATABASE/API/TESTING/INTEGRATIONS/SECURITY/DESIGN/CODEBASE. Không thay mã ứng dụng hoặc migration trong nhiệm vụ này. Baseline kiểm tra từ lượt rà soát cùng ngày: typecheck, 154 unit, 76 integration và hai build đạt; không coi là nghiệm thu KT01–KT28. Kiểm lượt tài liệu: đối chiếu nội dung nguồn, đủ tám bảng/28 ca và liên kết nội bộ; không chạy lại test ứng dụng vì chỉ đổi tài liệu.


## D040 — Chốt sales C0 kỹ thuật và triển khai backend C1 (29/10/2026)

Chọn module `apps/web/src/server/sales`, schema sales, API `/api/v1/sales/*` trong Next BFF hiện có. Tái sử dụng Supabase Auth/userClient, Zod, bounded parseBody và lỗi domain; không tái sử dụng bảng/state machine commerce sai nghiệp vụ. Thiết kế đủ tám bảng, quyền staff và trần số/retry reason tại [SALES_DESIGN](SALES_DESIGN.md); đây là lựa chọn triển khai, giữ nguyên requirements nguồn.

Đã thêm migration bốn bảng nền và staff; normalize/validate cả BFF và DB, UNIQUE/FK/RLS/grants/RPC, CRUD/detail/phân trang/active/delete theo dữ liệu hiện có. Không thêm UI hoặc C2–C6. Không seed staff tự động, không cấp quyền từ metadata. Chưa apply Supabase, không đổi production/history/lockfile và không chuyển dữ liệu marketplace.

C0 một phần: quyết định index khách/đơn PII còn chờ chủ dự án xử lý xung đột AGENTS trước C5. C1 chưa hoàn thành nghiệm thu: thiếu PostgreSQL nhiều connection và Supabase thật, KT06/21/22 phần phụ thuộc đơn/tồn để mốc sau. Docker socket bị từ chối kể cả ngoài sandbox; thiếu psql/initdb. Không coi Promise.all trên PGlite là cạnh tranh PostgreSQL. Xem [TESTING](TESTING.md) cho expected/actual và giới hạn.

Kiểm tra đã chạy: typecheck đạt; 154 unit đạt; backend Next build đạt. Integration cuối gồm 84 ca (8 ca sales) và chuỗi migration chạy PGlite; xem kết quả cuối TESTING. Đã rà diff phần thay đổi, không đổi requirements nguồn hoặc lockfile, giữ thay đổi có sẵn. Không commit/push/deploy.


## D041 — Đồng bộ tài liệu và quy tắc agent theo requirements CSDL (08/11/2026)

- **Bối cảnh/ủy quyền:** chủ dự án yêu cầu rà và xây dựng lại docs, roadmap, rule agent/Claude theo requirements mới, kèm gợi ý bước làm. Quy tắc cũ vẫn lấy marketplace/AI làm mục tiêu, cấm index PII nên mâu thuẫn REQUIREMENTS §6; nhiều tài liệu chỉ thêm banner nhưng thân bài còn hướng dẫn roadmap cũ.
- **Quyết định:** REQUIREMENTS/file nguồn/hash không đổi. AGENTS là nguồn chung cho một công ty, khách độc lập Auth, tám bảng, KT01–KT28 và C0–C6; CLAUDE/CODEX/hướng dẫn backend chỉ bổ sung. Giữ stack, schema sales/API đã chốt D040 và mã cũ; không đổi nghiệp vụ ứng dụng trong nhiệm vụ tài liệu.
- **Index nội bộ:** thay giới hạn chỉ index công khai bằng ba index sales riêng tư sản phẩm/khách/đơn đúng allowlist REQUIREMENTS §6; tách catalog công khai, key đọc/ghi tối thiểu, BFF/worker truy cập, không browser/public cache. Không index chat/token/secret. Cho phép thiết kế/triển khai C5 trên dev được phép, không phải ủy quyền gửi dữ liệu thật sang dịch vụ bên ngoài hoặc cấp credential. Chưa tạo index, chưa nghiệm thu ES sales.
- **Tài liệu:** viết lại README/ROADMAP/API/DATABASE/INTEGRATIONS/SECURITY/TESTING/DESIGN/CODEBASE theo sales; cập nhật OVERVIEW/FEATURES/SALES_DESIGN/LOCAL_DEV và hướng dẫn agent. Bảy bản kỹ thuật marketplace trước thay đổi lưu cùng docs dưới hậu tố -marketplace-baseline.md; roadmap cũ giữ reference. Bằng chứng lịch sử giữ nguyên ngày, không nâng trạng thái test.
- **Tiến độ:** C0 còn rà cổng thiết kế; C1 mới có backend/test cục bộ, thiếu UI, JWT/PostgREST và nhiều connection PostgreSQL. C2–C6 chưa triển khai/nghiệm thu. Giải quyết mâu thuẫn chính sách ES không làm C5 hoàn thành hoặc biến toàn C0 thành đạt.
- **Bước tiếp theo:** đóng C1 bằng môi trường dev/history an toàn, UNIQUE hai connection, quyền JWT thật và UI nền tối thiểu. Sau đó C2 tồn/ledger → C3 nháp/snapshot → C4 xử lý đơn → C5 ES → C6 đủ 28 ca. Không dùng runner marketplace/chat để nghiệm thu sales.
- **Kiểm tra tài liệu đã chạy:** 34 file Markdown sửa/tạo, 150 liên kết nội bộ tồn tại (kiểm đường dẫn, chưa kiểm anchor hay URL ngoài); hash nguồn CSDL đúng baseline, REQUIREMENTS.md không đổi, đủ KT01–KT28. Bảy bản lưu được so nội dung với HEAD và giữ nguyên phần gốc. `git diff --check` đạt; danh sách thay đổi chỉ Markdown. Rà pattern ưu tiên cũ trong tài liệu hiện hành không còn khớp; lịch sử D039/D040 giữ nguyên bối cảnh ngày cũ. Đây không phải kết quả kiểm thử ứng dụng.
- **Giới hạn/khôi phục:** chỉ tài liệu/quy tắc, không migration/lockfile/code/env, không apply/seed/commit/push/deploy. Có thể revert riêng patch tài liệu; không rollback/drop dữ liệu. Không chạy lại test ứng dụng hoặc nghiệm thu backend/dịch vụ thật vì không thay mã; C1 vẫn chưa hoàn thành.

## D042 — C1/C2 implementation và chia pha đồ án (16/11/2026)

- **Bối cảnh:** chủ dự án yêu cầu hoàn thành core C1/C2 và tổ chức roadmap thành ba pha trong ba tuần theo đúng requirements CSDL.
- **Phạm vi đã làm:** thêm API/UI C1 cho bốn nhóm dữ liệu nền; migration bổ sung cho inventory/ledger, RPC/API/UI phân bổ và biến động tồn C2. Tồn và ledger cùng transaction; `request_key` replay đúng payload và từ chối nội dung khác; direct table DML bị chặn. C3–C6 không được triển khai trong lát cắt này.
- **Kế hoạch:** Pha 1 chốt phần C0 phục vụ C1/C2 rồi làm C1–C2; C0 tổng thể còn quyết định phụ thuộc C5. Pha 2 gồm C3–C4; Pha 3 gồm C5–C6. Chi tiết và cổng KT ở [ROADMAP](ROADMAP.md).
- **Bằng chứng:** `pnpm check` đạt (154 unit, 89 integration, typecheck và Next build); `pnpm --dir frontend build` đạt. PostgreSQL 17.11 cô lập kiểm migration chain, unique races, cạnh tranh tồn, replay và grants; PGlite kiểm fault-injected rollback. Expected/actual tại [TESTING](TESTING.md).
- **Trạng thái/giới hạn:** C1/C2 implementation có, nhưng chưa đóng nghiệm thu Supabase vì môi trường thiếu Auth/JWT/PostgREST dev endpoint; rollback C2 chưa được fault-inject trên PostgreSQL thật. Không sửa DB hiện hữu, production, lịch sử migration hoặc secrets; không commit/push/deploy. Giữ acceptance pending cho tới khi đủ kiểm JWT/RLS thật.


## D043 — Áp dụng mô hình sales lên đúng project Shopbase (29/11/2026)

Theo yêu cầu trực tiếp của chủ dự án sửa CSDL đang dùng theo môn CSDL, đã bổ sung schema sales bằng ba migration sales hiện có trong một transaction, không replay/reset DB cũ. Project xác minh: shopbase `rbhqkpjvbnuhhfhwrhdo`; connector tài khoản khác không có quyền, thao tác qua Dashboard đang đăng nhập. Schema tám bảng nghiệp vụ + staff và hai RPC C1/C2 đã tồn tại, có PK/FK/CHECK/RLS và grants giới hạn. Thu hồi default/inherited grants sales, không mở public hoặc tự cấp staff.

Catalog 20.000/7.803 có giá, 2 profiles và các bảng cũ giữ số lượng trước/sau. Sales/staff chưa có dữ liệu. 13/13 integration sales đạt và bundle/kiểm nghiệp vụ C1/C2 qua PostgreSQL cô lập đạt; hosted chỉ SELECT xác minh cấu trúc/quyền/số lượng, không tạo fixture hoặc giả người dùng. Chưa kết luận C3/C4/C5, hosted JWT/PostgREST/UI hoặc KT01–KT28 hoàn thành. Không sửa migrations đã có, không tạo history CLI giả, commit/push/deploy ứng dụng. Chi tiết hash, cách áp dụng và khôi phục: [SALES_HOSTED_DEPLOYMENT](SALES_HOSTED_DEPLOYMENT.md).


## D044 — Áp dụng trước sản phẩm nguồn vào mô hình sales (29/11/2026)

Theo yêu cầu tiếp tục của chủ dự án, đã nhập trước 100 sản phẩm (20/nhóm), 5 danh mục và một kho đồ án vào đúng project Shopbase. Đây là seed COURSE_DEMO có khai báo: quy ước giá 25.000 VND/USD, ceil lên 1.000 VND; mô tả/metadata ghi rõ giá mẫu, không phải tỷ giá hiện hành hoặc giá bán thật. Catalog gốc giữ nguyên; source thiếu giá hoặc tên quá dài không được tự sửa để nhập. Mỗi sản phẩm giữ FK về nguồn và snapshot giá đầu qua hai bảng kỹ thuật mới. Tám bảng nghiệp vụ không thay đổi.

Tồn 100 cặp bằng 0, ledger/khách/đơn/staff vẫn trống. Không tự ghi nhập hàng, quyền nhân viên hoặc đồng bộ Elasticsearch. Seed chạy lại không nhân bản hoặc ghi đè tên/giá/tồn đã thay đổi; policy/collision/thiếu dữ liệu báo lỗi và rollback. Migration mới tạo bằng CLI, triển khai thủ công một transaction; không sửa history CLI hoặc migration cũ.

17/17 integration và typecheck đạt; migration/seed/replay đã kiểm trên PostgreSQL cô lập. Hosted SELECT xác nhận 100 links/0 mismatches, 100 zero-stock allocations, catalog 20.000/7.803 không đổi và metadata RLS đóng. Chưa nghiệm thu hosted JWT/UI, C3/C4/C5 hoặc đủ KT01–KT28. Chi tiết tại [SALES_CATALOG_IMPORT](SALES_CATALOG_IMPORT.md).


## D045 — Nhập toàn bộ 7.803 sản phẩm có giá và làm rõ kiến trúc hiện tại (29/11/2026)

Chủ dự án yêu cầu đưa hết 7.803 sản phẩm vào mô hình sales và giải thích toàn bộ dự án. Đã thêm 7.703, giữ nguyên 100 sản phẩm/giá/tồn cũ bằng kiểm JSON trước/sau trong transaction; tổng 7.803 source links và phân bổ tồn bằng 0. Không tạo staff/khách/đơn/nhập hàng giả hoặc index PII. Nguồn giữ 20.000/7.803 có giá.

70 tên nguồn dài được biên tập tên hiển thị <=200 với dấu …, nguyên văn giữ trong catalog/mô tả; không nới schema tên hoặc dùng cắt tên cho đầu vào API. Giá mẫu COURSE_DEMO giữ 25.000 VND/USD, ceil 1.000. Migration mới chỉ metadata selection/name policy và helper import riêng; seed ALL_PRICED idempotent, không refresh giá/tồn. CLI history không được tự giả lập cho thao tác Dashboard.

20/20 integration liên quan và typecheck pass; PostgreSQL cô lập kiểm full import/replay. Hosted SELECT xác minh đầy đủ 7.803/70 tên/0 price mismatch, 11/11 RLS, không grants đọc anon/direct DML authenticated. Local catalog HTTP 200, tìm kiếm HTTP 503 do Elastic chưa cấu hình, sales không JWT 401. Trang chủ đọc catalog, màn nội bộ đọc sales; nhập dữ liệu không tự thay luồng trang chủ. Chưa nghiệm thu C3/C4/C5, hosted JWT/UI hoặc toàn KT01–KT28. Xem [biên bản](SALES_CATALOG_FULL_IMPORT.md) và [giải thích](HOW_SHOPBASE_WORKS.md).

## D046 — Rút gọn đăng ký và đăng nhập cho đồ án (29/11/2026)

Trang `/auth` yêu cầu email đúng định dạng và một trường mật khẩu. Luồng đăng ký bỏ lựa chọn người dùng/người bán và ô nhập lại mật khẩu. Supabase Auth cấp phiên qua `signUp` hoặc `signInWithPassword`. Mở `/auth` trực tiếp đưa người dùng về `/profile`. Nếu được chuyển đến form từ trang yêu cầu đăng nhập, ứng dụng quay về URL đó trong cùng website sau khi form nhận phiên. Cấu hình Supabase local dùng `enable_confirmations = false` để cấp phiên ngay sau đăng ký. Với môi trường bật xác nhận email, luồng chờ xác nhận khi `signUp` trả về kết quả chưa có phiên.

Quyền staff tiếp tục được cấp riêng qua quy trình quản trị. Phạm vi sửa đổi gồm form, kiểm tra định dạng email và tài liệu cấu hình phát triển. [Cấu hình và kiểm thử local](LOCAL_DEV.md#đăng-ký-và-đăng-nhập-cho-đồ-án).

Chrome với Supabase local và BFF đã kiểm phiên ngay sau đăng ký, đăng ký trùng, đăng nhập lại, quay về `/internal/sales`, API trả 403 cho tài khoản thường và RLS hồ sơ giữa hai tài khoản. Một lần kiểm riêng với xác nhận email bật và Mailpit local đã kiểm đăng nhập bị từ chối trước xác nhận và mở hồ sơ sau khi đổi mã PKCE.


## D047 — Hoàn thiện DB vòng đời đơn C3/C4, chưa triển khai hosted (30/11/2026)

Theo yêu cầu hoàn thiện CSDL: thêm migration `20261129174232_sales_order_transactions.sql`
và RPC `public.sales_order_api(jsonb)` cho list/get/create/update/refresh_prices/delete/
confirm/complete/cancel. Tám bảng nghiệp vụ giữ nguyên; bổ sung order_requests riêng tư
để replay mutation nguyên tử theo actor/request_key/input chuẩn hóa. Không cấp staff
hoặc sửa giá/tên/tồn/catalog hiện có, không chạy trên hosted. Manager/sales ghi đơn,
warehouse đọc; anon/nonstaff/inactive bị chặn; không mở direct DML.

Giữ snapshot tên/giá/người nhận, refresh chỉ đổi giá rõ ràng, tổng NUMERIC trả string.
Khóa order/kho và inventory theo UUID, phối hợp C2 để chống oversell; ledger SALE/CANCEL
khớp kho/sản phẩm/lượng, độc lập key từng dòng. Trigger bảo vệ nội dung/trạng thái và
kiểm ledger tại commit. PostgreSQL thật phát hiện deferred trigger cần quyền nội bộ
sau RPC: đổi SECURITY DEFINER cho enforce_order_has_item và check_order_ledger, giữ
search_path rỗng và thu hồi EXECUTE, không nới quyền bảng cho người dùng.

C3/C4 mới hoàn thiện lát cắt DB/RPC, chưa đóng milestone: HTTP/BFF/UI và JWT/PostgREST
cho RPC mới còn thiếu; C5 Elasticsearch chưa làm. Hợp đồng, kiểm thử, điều kiện apply
và đường khôi phục tại [SALES_ORDER_DATABASE](SALES_ORDER_DATABASE.md). Không replay
chain vào hosted có history thủ công; rollback vận hành bằng thu hồi EXECUTE và
forward-fix, không xóa lịch sử hoặc receipt. Bằng chứng thực chạy tại [TESTING](TESTING.md).


## D048 — Áp dụng CSDL đơn hàng lên hosted Shopbase (30/11/2026)

Đã áp dụng duy nhất migration đơn hàng mới lên project rbhqkpjvbnuhhfhwrhdo, main
gắn nhãn PRODUCTION, theo ủy quyền cụ thể. Dashboard SQL Editor được dùng vì
connector không có quyền đúng project. Guard, timeout khóa và fingerprint 13 bảng
trong transaction bảo đảm dữ liệu cũ không đổi; lưu trước định nghĩa hai hàm bị thay.
Không replay history, seed, cấp staff hoặc tạo giao dịch mẫu trên hosted.

Sau commit: verifier đạt, 12/12 RLS, RPC/helpers đúng quyền; anon REST RPC trả
401/42501, SQL role smoke deny đạt. Chưa kiểm JWT staff mutation hoặc HTTP/UI đơn;
C3/C4 không đóng toàn bộ milestone. Advisor flags intentional SECURITY DEFINER
và RLS no policy được giải thích trong [receipt](SALES_ORDERS_HOSTED_DEPLOYMENT.md).
History CLI giữ nguyên, không tạo dữ liệu lịch sử giả để khớp migration tree.

## D049 — Đồng bộ tìm kiếm sales bằng outbox và worker riêng (05/12/2026)

Trigger ghi outbox cùng transaction nghiệp vụ, gộp một dòng mỗi thực thể; worker
ngoài request gọi RPC chỉ dành cho service_role, ghi Elasticsearch bằng external
version nên sự kiện cũ không đè mới; lỗi giữ lại hàng đợi với mã không chứa PII và
backoff. Reload tạo index mới, đối chiếu số lượng, đổi alias nguyên tử và tạm giữ
sự kiện để phát lại. BFF dùng khóa chỉ đọc, worker khóa chỉ ghi, không dùng chung
khóa/biến môi trường với catalog; mật khẩu quản trị chỉ cho setup/reload. Mới áp
dụng và kiểm trên local; chưa apply hosted. Khôi phục: migration mới gỡ trigger
`*_search_outbox`, forward-fix rồi reload.
