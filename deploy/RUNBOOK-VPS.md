# Runbook triển khai Innsync lên VPS (CloudFly, Ubuntu)

Chỉ dùng **dữ liệu giả** cho đến khi có đăng nhập thật, phân quyền ở máy chủ và hợp đồng xử lý dữ liệu (xem checklist go-live).

## 0. Chuẩn bị
- IP máy chủ, mật khẩu root (CloudFly > máy chủ > Tổng quan / Console).
- Tên miền: chưa có thì bỏ qua, script dùng `<ip>.sslip.io` (vẫn có HTTPS). Có rồi thì tạo bản ghi **A** (`@` và `www`) trỏ về IP.
- Làm trên **máy cá nhân**, dùng PowerShell.

## 1. Đăng nhập
```
ssh root@IP_CUA_BAN
```

## 2. Tải mã và cài đặt nền tảng (chạy với root)
```
apt-get update && apt-get install -y git
git clone https://github.com/hungvo211/innsync-demo.git /opt/innsync
bash /opt/innsync/deploy/setup.sh
```
Mất khoảng 3–6 phút. Script: cập nhật hệ thống, tường lửa (chỉ 22/80/443), fail2ban, tự cập nhật bản vá, Docker, user `innsync`, swap 2 GB.

## 3. Cấu hình và chạy (chuyển sang user innsync)
```
su - innsync
cd /opt/innsync/deploy
bash gen-env.sh          # hoặc: bash gen-env.sh ten-mien.vn
```
**Lưu ngay** `SITE_PASSWORD`, `DATA_KEY`, `BACKUP_PASSPHRASE` vào trình quản lý mật khẩu (chỉ hiện một lần). Rồi:
```
bash deploy.sh
bash install-cron.sh     # backup tự động 02:30 mỗi ngày
```
Mở `https://<tên miền hoặc ip-với-dấu-gạch.sslip.io>`: trình duyệt hỏi mật khẩu (tên đăng nhập gõ gì cũng được, mật khẩu là `SITE_PASSWORD`).

Lần đầu chờ 1–2 phút để Caddy lấy chứng chỉ HTTPS. Nếu không vào được: kiểm tra DNS, và xem CloudFly có tường lửa riêng chặn cổng 80/443 không.

## 4. Kiểm tra sau khi chạy
```
docker compose ps                 # 3 dịch vụ: db, app, caddy (healthy/running)
docker compose logs --tail 50 app
curl -s https://<tên-miền>/healthz   # {"ok":true}
bash backup.sh && ls -lh ~/backups   # thử backup một lần
```
Thử khôi phục ít nhất một lần trước khi tin vào backup (mục 6).

## 5. Cập nhật bản mới
```
su - innsync
cd /opt/innsync/deploy && bash deploy.sh
```
Tự backup trước (vào `~/backups-deploy`, giữ 14 bản), tự quay về bản cũ nếu bản mới không lên.

**Tự động cập nhật** (bật một lần, user innsync):
```
bash install-auto-update.sh        # tắt: bash install-auto-update.sh off
tail ~/auto-update.log             # nhật ký
```
Mỗi 5 phút máy chủ xem nhánh `main`; chỉ cập nhật khi bộ test trên GitHub đã đạt. Bản lỗi bị bỏ qua cho tới khi có bản mới hơn. Ai đẩy được mã lên `main` là thay đổi được trang thật: bật xác thực 2 lớp cho tài khoản GitHub. Repo chuyển sang riêng tư thì máy chủ cần khóa đọc riêng, nếu không sẽ ngừng tự cập nhật. Phiên bản đang chạy: `https://<tên miền>/healthz`.

## 6. Backup và khôi phục
- Backup nằm ở `~/backups` (file `.enc`, mã hóa AES-256 bằng `BACKUP_PASSPHRASE`), giữ 14 bản.
- **Phải có bản sao ngoài máy chủ.** Tạm thời: mỗi tuần tải thư mục `backups` về máy cá nhân bằng `scp -r innsync@IP:backups .`. Về sau đặt `BACKUP_RSYNC_TARGET` trong `.env` để tự đẩy sang máy khác ở Việt Nam.
- Bật Auto Backup của CloudFly (đã khuyến nghị) làm lớp thứ hai.
- Khôi phục: `bash restore.sh ~/backups/innsync-XXXX.sql.gz.enc` (hỏi xác nhận, xóa DB hiện tại rồi nạp lại).

## 7. Khóa SSH và tắt đăng nhập mật khẩu (làm sớm, không để lâu)
Trên máy cá nhân tạo khóa (`ssh-keygen -t ed25519 -C "innsync"`), lấy dòng khóa công khai (`type $env:USERPROFILE\.ssh\id_ed25519.pub`), rồi trên máy chủ với root:
```
bash /opt/innsync/deploy/harden-ssh.sh "ssh-ed25519 AAAA... innsync"
```
Script yêu cầu bạn mở cửa sổ mới, đăng nhập thử bằng `ssh innsync@IP` thành công rồi mới tắt mật khẩu và đăng nhập root. Từ đó chỉ vào bằng `ssh innsync@IP`.

## 8. Sự cố thường gặp
| Hiện tượng | Xử lý |
|---|---|
| Trang không mở | `docker compose ps`; `docker compose logs caddy`; kiểm tra DNS và cổng 80/443 |
| 401 lặp lại | Sai `SITE_PASSWORD`; xem `grep SITE_PASSWORD .env`. 10 lần sai/phút từ một IP bị khóa 1 phút |
| App khởi động lại liên tục | `docker compose logs app`; thường do thiếu biến trong `.env` |
| Ổ đĩa gần đầy | `df -h /`; `docker system prune -f`; xóa bớt backup cũ |
| Khởi động lại toàn bộ | `docker compose restart` (máy chủ tự chạy lại dịch vụ khi reboot) |

## 9. Tài khoản đăng nhập
Máy chủ mới cài có tài khoản demo và được khóa ngoài bằng `SITE_PASSWORD`. Khi tạo tài khoản thật, tài khoản demo bị xóa, đăng nhập được kiểm tra ở máy chủ và lớp `SITE_PASSWORD` tự tắt:
```
cd /opt/innsync/deploy
docker compose exec app node --disable-warning=ExperimentalWarning src/accounts.mjs replace-demo
```
Lệnh hiện mật khẩu ban đầu một lần; mỗi tài khoản phải đổi ở lần đăng nhập đầu. Quên mật khẩu:
```
docker compose exec app node --disable-warning=ExperimentalWarning src/accounts.mjs reset <tên đăng nhập>
```
- Đăng nhập được: Quản trị SaaS, Chủ khách sạn, nhân viên khách sạn. Các vai trò Dev, Hỗ trợ, Trưởng nhóm Sale, Sale chưa mở cho đến khi máy chủ giới hạn được dữ liệu của họ.
- Khôi phục bản backup tạo **trước** khi có tài khoản thật sẽ đưa tài khoản demo và lớp `SITE_PASSWORD` trở lại; khi đó chạy lại `replace-demo`.

## 10. Thông báo đẩy
Không cần cấu hình thêm: khóa gửi được tạo từ `DATA_KEY` (đổi `DATA_KEY` thì mọi thiết bị phải bật lại thông báo). Máy chủ cần ra được internet (HTTPS) tới Google, Apple, Mozilla, Microsoft. Kiểm tra lỗi: `docker compose logs app | grep push`.

## 11. Trang giới thiệu innsync.vn
- Tệp tĩnh trong `site/` (tiếng Việt ở `/`, tiếng Anh ở `/en/`), Caddy phục vụ; `www` chuyển về tên miền gốc. Tên miền khác: đặt `SITE_DOMAIN` trong `.env`.
- Sửa nội dung: `tools/site/design.dc.html` (tiếng Việt), `tools/site/content.py` (bản dịch), `tools/site/privacy.*.html`, rồi chạy `python3 tools/site/build.py`.
- Mẫu đăng ký gửi vào bảng `leads`; Quản trị SaaS xem ở tab Khách hàng. Tự xóa sau 12 tháng, đúng như chính sách bảo mật đã công bố.

## 12. Bí mật
Không gửi `.env`, `SITE_PASSWORD`, `DATA_KEY`, `BACKUP_PASSPHRASE`, mật khẩu root hay khóa riêng cho bất kỳ ai, kể cả trong chat. Khi cần hỗ trợ, dán log đã xóa các giá trị bí mật.

## 13. Bật Channex (kênh OTA)
Máy chủ đã có sẵn mọi thứ: chỉ cần khóa API. Khi chưa có khóa, các chức năng Channex tự tắt.
1. Bản thử (staging): đăng ký tài khoản tại https://staging.channex.io, vào Profile → API Keys, tạo khóa.
2. Trên máy chủ, tự sửa `.env` (không gửi khóa vào chat):
   ```
   cd /opt/innsync/deploy
   nano .env      # CHANNEX_API_KEY=<khóa>, CHANNEX_BASE=https://staging.channex.io/api/v1
   docker compose up -d app
   docker compose logs app | grep "Channex"   # phải thấy: Channex https://staging.channex.io/api/v1
   ```
   `WEBHOOK_SECRET` và `PUBLIC_URL` đã có sẵn (do `gen-env.sh` tạo và docker-compose đặt). Thiếu `WEBHOOK_SECRET` thì chạy `openssl rand -hex 24` và thêm vào `.env`.
3. Đăng nhập app bằng tài khoản Quản trị SaaS → Khách hàng → chọn khách sạn → "Kết nối Channex". Innsync tạo khách sạn, hạng phòng, gói giá trên Channex, đăng ký webhook, rồi gửi 500 ngày tồn kho và giá. Khách sạn đã có trên Channex thì dán mã khách sạn (property ID) trước khi bấm.
4. Trong Channex: nối từng kênh OTA (Booking.com, Agoda, Expedia…) với khách sạn và ánh xạ phòng, gói giá của kênh vào hạng phòng, gói giá Innsync vừa tạo.
5. Từ đó máy chủ tự làm mỗi phút: nhận đặt phòng (lưu trước rồi mới xác nhận với Channex, vì Channex xóa thông tin liên lạc của khách sau khi xác nhận), đưa vào dữ liệu khách sạn, rồi chỉ gửi những ngày có thay đổi về tồn kho, giá, điều kiện bán. Đồng bộ đầy đủ tự chạy tối đa một lần mỗi 24 giờ, khoảng 1–5 giờ sáng.
6. Chạy thử đủ 14 bài kiểm tra chứng nhận PMS của Channex trên staging, nộp kết quả, rồi họp duyệt. Đạt thì Channex cấp khóa production: đổi `CHANNEX_API_KEY` và `CHANNEX_BASE=https://app.channex.io/api/v1`, chạy lại `docker compose up -d app`, rồi bấm "Kết nối Channex" lại cho từng khách sạn (khách sạn production là bản mới, khác staging).
7. Theo dõi: `docker compose logs app | grep -i channex`. Đặt phòng không ghép được hạng phòng hiện ở "cần xử lý tay" trong trang khách sạn của Quản trị SaaS.
