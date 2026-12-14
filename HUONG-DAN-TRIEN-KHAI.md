# Hướng dẫn đưa Innsync lên chạy thử (Render, miễn phí)

Mục đích: có một đường dẫn chung để nhiều người, nhiều thiết bị cùng dùng một dữ liệu. **Chỉ dùng dữ liệu giả.** Chưa nối Channex.

## Cần chuẩn bị
- Tài khoản GitHub (repo `hungvo211/innsync-demo` đã có).
- Một mật khẩu truy cập trang, ít nhất 12 ký tự. Người test phải nhập mật khẩu này trước khi vào được.

## Bước 1. Đăng ký Render
Vào render.com, chọn **Sign up with GitHub**. Gói miễn phí không yêu cầu thẻ.

## Bước 2. Tạo cơ sở dữ liệu
1. Bấm **New +**, chọn **PostgreSQL**.
2. Name: `innsync-db`. Instance Type: **Free**. Bấm **Create Database**.
3. Đợi trạng thái **Available**, rồi sao chép **Internal Database URL** (dạng `postgresql://...`).

## Bước 3. Tạo web service
1. Bấm **New +**, chọn **Web Service**, chọn repo `innsync-demo` rồi **Connect**.
2. Language: **Docker**. Branch: `main`. Instance Type: **Free**.
3. Mục Environment Variables, thêm hai biến:
   - `DATABASE_URL` = Internal Database URL vừa sao chép
   - `SITE_PASSWORD` = mật khẩu truy cập bạn chọn
4. Bấm **Create Web Service** và đợi 3–6 phút đến khi trạng thái **Live**.

(Cách nhanh hơn: **New +** → **Blueprint** → chọn repo. Tệp `render.yaml` sẽ tạo cả hai thứ, Render tự sinh `SITE_PASSWORD` và bạn xem nó ở Environment của service. Nếu Blueprint báo lỗi thì dùng các bước tay ở trên.)

## Bước 4. Dùng thử
1. Mở địa chỉ `https://tên-của-bạn.onrender.com`.
2. Trình duyệt hỏi mật khẩu: tên đăng nhập gõ gì cũng được, mật khẩu là `SITE_PASSWORD`.
3. Đăng nhập app bằng tài khoản demo (mật khẩu chung trong màn hình đăng nhập, mục "Dùng tài khoản demo").
4. Thử trên hai thiết bị: đặt phòng ở máy này, máy kia tự cập nhật sau tối đa khoảng 8 giây.

## Cập nhật bản mới
Mỗi lần bản mới được đẩy lên nhánh `main` của GitHub, Render tự triển khai lại. Dữ liệu nằm trong Postgres nên không mất.

## Giới hạn của gói miễn phí
- Không có ai dùng 15 phút thì service ngủ; lần mở sau chờ khoảng 1 phút.
- Postgres miễn phí **hết hạn sau 30 ngày** và không có sao lưu. Trước ngày đó hãy xuất dữ liệu ở tab "Dữ liệu & xuất", hoặc tạo database mới rồi đổi `DATABASE_URL`.
- Chỉ nên có một service đang chạy trong gói miễn phí.

## Điều cần biết về mức bảo mật của bản test
- Lớp bảo vệ duy nhất là mật khẩu truy cập trang. Ai có mật khẩu đó thì đọc được toàn bộ dữ liệu, kể cả mã băm mật khẩu người dùng trong app.
- Đăng nhập trong app vẫn kiểu demo (kiểm tra ở trình duyệt), quyền chi tiết vẫn chỉ chặn ở giao diện.
- Khi hai người sửa cùng lúc, thao tác đến sau bị từ chối và app tự tải lại bản mới kèm thông báo. Không có dữ liệu bị ghi đè âm thầm.
- Phiên bản có đăng nhập thật và phân quyền ở máy chủ sẽ làm trước khi nhận khách thật.
