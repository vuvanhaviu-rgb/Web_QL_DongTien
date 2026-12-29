# Hướng dẫn vận hành web Quản lý dòng tiền (VH Agency)

Web chạy trên 3 dịch vụ miễn phí: **GitHub** (giữ mã web và tự đưa lên mạng), **Firebase** (lưu dữ liệu và đăng nhập), **Facebook Marketing API** (lấy chi phí quảng cáo). Địa chỉ web: https://vhagency.io.vn

## 1. Dữ liệu nằm ở đâu
- **Firebase Firestore (dự án qldt-188a5):** toàn bộ dữ liệu: khách hàng, bảng giá, bảng chi tiêu từng ngày, chi tiêu Facebook, thông tin tài khoản quảng cáo, số dư ngân hàng, ngưỡng và ngày thanh toán bạn nhập. Chỉ tài khoản đăng nhập mới đọc và ghi được.
- **GitHub (kho Web_QL_DongTien):** chỉ chứa mã web, **không chứa dữ liệu kinh doanh**. Hai mã bí mật nằm ở Settings → Secrets and variables → Actions: `FB_TOKEN` (mã Facebook) và `FIREBASE_SA` (khóa ghi vào Firebase).
- **Máy của bạn:** file sao lưu bạn tải về (mục 6).

## 2. Cập nhật web
Mọi thay đổi trên kho GitHub (nhánh main) tự đưa lên mạng sau khoảng 1 phút (workflow "Deploy UI to GitHub Pages"). Sau đó nhấn **Ctrl + Shift + R** để tải bản mới. Trên điện thoại, đóng hẳn app rồi mở lại.

## 3. Đăng nhập và luật bảo mật Firebase
- Tài khoản đăng nhập: Firebase → Authentication → Users → Add user (email + mật khẩu).
- Luật Firestore (Firestore Database → Rules → Publish):

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /shares/{token} {
      allow get: if true;
      allow write: if request.auth != null;
    }
    match /refresh/{token} {
      allow create, update: if request.resource.data.keys().hasOnly(['at']) && request.resource.data.at is number;
    }
    match /{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}
```
Đoạn `shares` cho phép người ngoài xem đúng một bảng chi tiêu khi có link chia sẻ. Không xem được dữ liệu khác. Đoạn `refresh` chỉ cho phép khách bấm nút **Làm mới** trên link chia sẻ gửi một yêu cầu nhỏ (một con số thời gian), không đọc được gì.

## 4. Lấy chi phí từ Facebook
**Cách hoạt động:** workflow "Kéo chi phí Facebook" chạy `scripts/fb-sync.js`, đọc chi phí các chiến dịch và ghi vào Firebase.
- Nhập **ID tài khoản quảng cáo** cho từng khách ở mục Khách hàng (một khách có thể có nhiều ID, cách nhau bằng dấu phẩy).
- **Tách chi phí theo khách:** khi một tài khoản chạy cho nhiều khách, web nhận chiến dịch có tên trùng đúng tên khách. Chiến dịch không trùng tên thì tính theo **từ khóa Live / Bài viết** điền trong form khách hàng.
- **Tự điền bảng chi tiêu (mục Khách hàng):** chỉ một lần mỗi ngày, lần đồng bộ đầu tiên từ **10:00 sáng** giờ Việt Nam ghi số chuẩn của hôm qua rồi khóa. Trong ngày, **Tổng quan và link chia sẻ** vẫn hiện số thực kéo từ Facebook (khách có link chia sẻ: 15 phút một lần; các khách còn lại: 1 tiếng một lần) nhưng số này không được ghi vào bảng chi tiêu của khách.
- Chạy ngay: github.com/vuvanhaviu-rgb/Web_QL_DongTien/actions/workflows/fb-sync.yml → **Run workflow**. Chạy tay bình thường chỉ kéo khách có link chia sẻ và khách đang lỗi; muốn kéo luôn **tất cả khách và thông tin tài khoản quảng cáo** thì tick ô **all**; tick **full** để quét lại cả 40 ngày (cũng kéo tất cả).

**Cách chia lịch kéo dữ liệu:** cron-job.org gọi mỗi 15 phút, mỗi lần máy chủ tự quyết định kéo gì:
- **Khách đang bật link chia sẻ:** lần nào cũng kéo, nên link của khách luôn mới trong khoảng 15 phút.
- **Các khách còn lại và thông tin tài khoản quảng cáo (dư nợ, ngưỡng, thẻ):** 1 tiếng một lần, vào lần chạy đầu tiên của mỗi giờ (giờ Việt Nam). Quét đủ 40 ngày và chốt bảng chi tiêu hôm qua vẫn làm ở lần chạy đầu tiên sau 10h sáng như trước. Mốc nào bị lỡ thì lần chạy kế tiếp làm bù.
- **Khách bị lỗi** (ví dụ Facebook báo lỗi tạm thời) được thử lại ở lần chạy 15 phút sau, không phải chờ hết giờ. Banner lỗi trên web tự mất khi hết lỗi.
- **Bộ đếm thời gian làm mới:** dưới tiêu đề các mục Tổng quan, Spend hiện tại, Chi Tiêu Gửi Khách và TKQC Meta có dòng "tự làm mới sau mm:ss" (khách có link chia sẻ và các khách khác), link của khách cũng hiện "Tự làm mới sau …". Giờ này ước tính theo nhịp của lần chạy gần nhất; khi về 0 sẽ hiện "đang làm mới…", số mới tự hiện, không cần tải lại trang. Nếu máy chủ trễ quá 45 phút thì hiện "đang trễ" (kèm banner cảnh báo).
- Không cần đổi gì ở cron-job.org: vẫn gọi mỗi 15 phút như cũ. Ở mục Thống kê, khung "Link đang bật chia sẻ" hiện giờ máy chủ kiểm tra gần nhất và giờ kéo đủ tất cả khách gần nhất.

**Lịch chạy định kỳ (mỗi 15 phút):** lịch tự động của GitHub hay bị chậm, nên dùng thêm cron-job.org gọi GitHub:
- URL: `https://api.github.com/repos/vuvanhaviu-rgb/Web_QL_DongTien/actions/workflows/fb-sync.yml/dispatches`
- Phương thức POST, body `{"ref":"main"}`
- Headers: `Authorization: Bearer <mã GitHub chỉ có quyền Actions của kho này>`, `Accept: application/vnd.github+json`, `Content-Type: application/json`
- Lịch: mỗi 15 phút. Kết quả đúng khi Test run báo 204.
- Mã GitHub nằm ở github.com/settings/personal-access-tokens. Nếu lộ mã, bấm **Regenerate token** rồi dán mã mới vào cron-job.org.

**Đổi mã Facebook (`FB_TOKEN`):** Business Settings → Người dùng hệ thống → Tạo mã, tick `ads_read`, `ads_management`, `business_management`. Dán vào GitHub Secrets, ghi đè `FB_TOKEN`. Không gửi mã vào chat hay file công khai.

## 5. Mục Quản lý TKQC Meta
- **Bảng tài khoản quảng cáo:** dư nợ hiện tại và 4 số cuối thẻ lấy tự động từ Facebook, cập nhật 1 tiếng một lần (cần số mới ngay thì chạy tay "Kéo chi phí Facebook" có tick **all**). **Ngưỡng thanh toán** và **ngày thanh toán dự kiến** Facebook không trả về, nên bạn tự nhập từ Ads Manager → Thanh toán. Ô nào chưa có dữ liệu hiện "Chưa xác định", web không tự đoán.
- **Cảnh báo:** báo "Sắp chạm ngưỡng" khi còn dưới 20% ngưỡng, "Đã chạm ngưỡng" khi dư nợ ≥ ngưỡng.
- **Ô chỉ số:** Dư nợ hiện tại, Tổng ngưỡng, Số dư ngưỡng còn lại (ngưỡng − dư nợ), Số dư ngân hàng (bạn nhập), Phí thanh toán (dư nợ × 1,1%), Tổng dư nợ khách hàng, và **Số dư thực tế = Số dư ngân hàng − Dư nợ − Phí + Dư nợ khách hàng**.
- **Danh sách công nợ khách:** lấy từ bảng chi tiêu từng khách. Còn nợ = (chi phí quảng cáo + phí dịch vụ) − số khách đã chuyển. **Quá hạn** là khách còn nợ và có dòng chưa thanh toán từ 3 ngày trở lên. Mục **Thống kê** cũng dùng cùng nguồn số liệu này.

## 6. Sao lưu dữ liệu (nên làm mỗi tuần)
- Cột menu trái có khung **Sao lưu dữ liệu**. Bấm **Tải bản sao lưu** để tải file `.json` chứa toàn bộ dữ liệu. Cất ở ít nhất 2 nơi (máy tính và Google Drive hoặc email).
- **Khôi phục:** đăng nhập, vào Cài đặt, bấm **Khôi phục từ file** và chọn file .json gần nhất. Ngay bên dưới hiện khung tóm tắt (file có bao nhiêu khách, dòng chi tiêu...). Bấm **Khôi phục N bản ghi** để ghi vào, hoặc **Hủy** để thôi. Khi xong khung báo kết quả và không tự biến mất. Dữ liệu cùng mã bị ghi đè, dữ liệu thêm sau ngày sao lưu vẫn còn.
- Firebase có thể tự sao lưu hằng ngày (Firestore → Disaster Recovery), nhưng cần nâng gói Blaze và gắn thẻ thanh toán. Nếu dùng, đặt hạn mức chi tiêu thấp.

## 7. Chia sẻ bảng chi tiêu cho khách
Mở bảng chi tiêu của khách → **Tạo link chia sẻ** → **Sao chép** gửi khách. Link chỉ xem, không có phí ngân hàng và phí thực nhận. Muốn thu hồi, bấm **Tắt chia sẻ**.

**Nút Làm mới trên link chia sẻ:** khách bấm nút này để xem số thực tế. Link công khai không được chứa mã Facebook nên nút chỉ gửi một yêu cầu; cứ mỗi phút GitHub chạy workflow **Làm mới theo yêu cầu (link chia sẻ)**, nếu có yêu cầu thì kéo số Facebook của riêng khách đó (hôm qua và hôm nay) rồi cập nhật link, thường xong sau 1 đến 2 phút. Không có yêu cầu thì thoát ngay, không gọi Facebook. Mỗi link chỉ được làm mới tối đa 2 lần mỗi phút. Cần cài một lần:
1. Cập nhật luật Firestore như mục 3 (thêm đoạn `refresh`) rồi Publish.
2. Trên cron-job.org tạo thêm một lịch **mỗi 1 phút**, giống lịch kéo Facebook nhưng URL là `https://api.github.com/repos/vuvanhaviu-rgb/Web_QL_DongTien/actions/workflows/lam-moi-yeu-cau.yml/dispatches` (POST, body `{"ref":"main"}`, cùng các Headers và cùng mã GitHub).
Chưa cài hai bước này thì khách bấm sẽ thấy báo chưa gửi được hoặc đợi mãi không có số mới.

## 8. Cài thành app trên điện thoại
Mở https://vhagency.io.vn bằng trình duyệt điện thoại → menu trình duyệt → **Thêm vào màn hình chính** (hoặc **Cài đặt ứng dụng**).

## 9. Thẻ Chi Tiêu Gửi Khách (báo cáo gửi Zalo)
1. Vào **Cài đặt** → mục *Thông tin chuyển khoản*: nhập ngân hàng, mã ngân hàng (Techcombank là TCB), số tài khoản, chủ tài khoản và số điện thoại liên hệ. Sửa xong bấm ra ngoài ô để tự lưu.
2. Vào thẻ **Chi Tiêu Gửi Khách**. Phía trên có các nút chọn thời gian: *Hôm nay, Hôm qua, 3 ngày, 7 ngày, 14 ngày, 30 ngày, Tháng này, Năm nay, Ngày khác*. Danh sách bên dưới đánh số thứ tự tất cả khách, khách có chạy quảng cáo trong khoảng đã chọn được xếp lên đầu cùng số chi phí; gõ tên vào ô tìm kiếm để lọc nhanh.
3. Ở cuối mỗi dòng khách có nút **Tạo ảnh báo cáo**. Bấm vào, ảnh báo cáo của khách đó hiện ra bên phải (trên điện thoại hiện cả màn hình, có nút quay lại). Chưa bấm khách nào thì chưa hiện ảnh.
4. Ảnh là hình **vuông**. Bạn chỉ cần **nhấn giữ / bấm chuột phải vào ảnh → Sao chép ảnh** rồi dán vào Zalo gửi khách (không cần tải về).
5. Ảnh tự thay đổi theo khách: shop chỉ chạy bài viết thì chỉ có cột *Bài viết*, shop chỉ chạy Live thì chỉ có cột *Live*, chạy cả hai thì hiện cả hai. Cột *Tổng chi phí* = phí ads + phí dịch vụ theo % riêng của khách.
6. Mã QR được tự tạo ngay trong trang theo chuẩn VietQR, có sẵn số tiền nợ và nội dung `VH <MÃ KHÁCH> <ngàythángnay>` (không cần mạng ngoài). Ngân hàng và số tài khoản lấy ở Cài đặt (mã ngân hàng ngắn như TCB, VCB, MB, ACB, BIDV… hoặc mã BIN 6 số). Chỉ khi không tạo được (ví dụ mã ngân hàng lạ) mới thử tải từ img.vietqr.io, rồi cuối cùng dùng ảnh QR tĩnh (`assets/ma-qr-techcombank.png`, không có sẵn số tiền) kèm cảnh báo vàng.
7. Tổng cần thanh toán bằng số *Còn nợ* ở thẻ Khách hàng. *Số tiền cần chuyển* và mã QR được bỏ 3 số lẻ cuối thành 000 (ví dụ 10.959.022 → 10.959.000). Phần lẻ còn sót dưới 1.000đ sau khi khách chuyển được bỏ luôn, coi như đã thanh toán đủ, không cộng sang kỳ sau. Khách trả một phần thì được trừ vào ngày cũ nhất trước; ngày nào trả đủ thì không hiện. Khách đã trả đủ hiện "Đã thanh toán đủ". Khách chuyển khoản trước còn dư tiền (từ 1.000đ) vẫn tạo được ảnh, trong ảnh hiện chi tiêu quảng cáo của hôm qua, "Số dư còn lại" màu xanh và mã QR (không có sẵn số tiền) để khách chuyển thêm khi cần; danh sách bên trái ghi "Dư ..." cho khách đó.

Khoản nợ lẻ dưới 1.000đ (hoặc dư dưới 1.000đ) được coi là 0 ở mọi nơi: Dư nợ cuối của từng khách, Tổng công nợ, số khách còn nợ, Payment History và ảnh báo cáo. Dữ liệu gốc trong bảng chi tiêu không bị sửa, nên nếu sau này nợ của khách lên từ 1.000đ trở lên thì khoản lẻ đó lại được tính vào.

## 10. Xóa chi tiêu theo tháng
Vào **Cài đặt** → mục *Xóa chi tiêu theo tháng*: chọn tháng, app báo sẽ xóa bao nhiêu dòng của bao nhiêu khách. Bước 1 bấm *Tải bản sao lưu* (bắt buộc, để còn khôi phục), bước 2 bấm *Xóa chi tiêu tháng …* rồi bấm thêm lần nữa để xác nhận (có nút *Hủy*). Chỉ xóa các dòng trong Bảng chi tiêu của tháng đó cho mọi khách; số Spend lấy từ Facebook không bị xóa. Công nợ của khách sẽ tính lại theo số còn lại. Các ngày đã xóa (đến hôm qua) được ghi nhớ để hệ thống không tự điền lại lúc 10h sáng.

## 11. Thu gọn menu bên trái

Trên máy tính, nút **Thu gọn menu** ở đầu cột menu cho phép đóng cột lại để bảng rộng hơn. Bấm nút mũi tên nhỏ để mở lại. Trình duyệt nhớ lựa chọn của bạn. Trên điện thoại menu nằm ở thanh dưới nên không có nút này.

## 12. Tên trên tab trình duyệt

Mỗi thẻ hiện tên riêng trên tab, ví dụ "Tổng quan · VH Agency". Khi mở một khách, tab hiện tên khách đó ("C Châu · Khách hàng · VH Agency"). Địa chỉ trang cũng ghi đúng khách (đuôi `#khach-hang/...`), nên bấm chuột phải mở tab mới hoặc tải lại trang vẫn giữ đúng khách.

## 13. Sắp xếp danh sách khách hàng

Ở mục Khách hàng, bấm vào tên cột để sắp xếp. Cột số (Fee Dịch Vụ, Tổng Ngân Sách, Tổng Phí, Còn nợ): bấm lần 1 là cao đến thấp, lần 2 là thấp đến cao, lần 3 về mặc định (xếp theo Tổng Ngân Sách). Cột chữ (Tên Khách, Liên hệ, Link Page, Sản Phẩm): lần 1 là A đến Z, lần 2 là Z đến A, lần 3 về mặc định. Mũi tên cạnh tên cột cho biết đang xếp theo cột nào. Trình duyệt nhớ cách xếp. Trên điện thoại dùng ô chọn "Sắp xếp" bên cạnh ô tìm kiếm.

## Lưu ý an toàn
- Không bao giờ dán mã `FB_TOKEN`, `FIREBASE_SA` hay mã GitHub vào chat, ảnh chụp màn hình hay file trong kho. Lỡ lộ thì tạo lại mã ngay.
- Gói miễn phí của Firebase và GitHub đủ dùng cho vài chục khách.

## 14. Ẩn / hiện số liệu từng ô ở trang Tổng quan
- Mỗi ô ở trang **Tổng quan** (6 thẻ số liệu, biểu đồ "Chi quảng cáo", "Cần thu sớm", "Công nợ") có một biểu tượng **con mắt** ở góc phải.
- Bấm con mắt của ô nào thì chỉ ô đó bị làm mờ (icon đổi thành con mắt gạch chéo). Bấm lại để hiện. Các ô khác không bị ảnh hưởng.
- Trình duyệt nhớ ô nào đang ẩn cho lần mở sau. Dữ liệu không bị đổi.

## 15. Bảng chiến dịch trên link chia sẻ (có chỉ số quảng cáo)
- Bảng "Chiến dịch đang chạy" trên link khách có các cột: **Chiến dịch · Ngày tạo · Ngày kết thúc · Phân phối · Ngân sách · Người tiếp cận · Lượt hiển thị · Lượt xem · Chi phí trên lượt xem · Số tiền đã chi tiêu**. Dòng cuối là tổng của ngày đang chọn.
- Muốn bớt cột cho khách nào: vào **Khách hàng → chọn khách** (đã bật link chia sẻ), dưới ô link có nhóm tick **"Cột hiện trên bảng chiến dịch của khách"**; bỏ tick cột nào thì cột đó biến mất khỏi link của khách đó. Cột Chiến dịch và Số tiền đã chi tiêu luôn có.
- Số lấy từ Facebook cùng lần đồng bộ chi phí (đã có quyền ads_read, không cần đổi token). Khách bật link chia sẻ có số mới sau khoảng 15 phút; các ngày cũ trong 7 ngày hiện "—" đến lần quét đủ lúc 10h sáng (hoặc chạy tay "Kéo chi phí Facebook" có tick full).
- Ý nghĩa: **Ngày kết thúc** để trống ở Facebook thì hiện "Đang diễn ra"; **Phân phối** là trạng thái hiện tại của chiến dịch (Đang chạy, Đã tắt…); **Ngân sách** là ngân sách ngày hoặc trọn đời của chiến dịch (nếu đặt ở nhóm quảng cáo thì cộng các nhóm đang bật); **Lượt xem** là lượt xem video 3 giây; **Chi phí trên lượt xem** = số tiền chi tiêu ÷ lượt xem; **Người tiếp cận** ở dòng tổng không phải tổng cộng các dòng: một người xem nhiều chiến dịch trong ngày chỉ được tính một lần, nên số tổng nhỏ hơn hoặc bằng tổng các dòng (đúng như Facebook hiển thị). Máy chủ hỏi Facebook số đã loại trùng này cho ngày nào có từ 2 chiến dịch trở lên (ngày chỉ 1 chiến dịch thì lấy thẳng số của chiến dịch đó); nếu Facebook chưa trả lời được thì ô tổng hiện "—" thay vì đoán.

## 16. Nhật ký chạy trên GitHub (kho công khai)
- Kho Web_QL_DongTien để công khai nên **nhật ký các lần chạy trên GitHub Actions ai cũng xem được**. Vì vậy nhật ký không in tên khách, mã tài khoản quảng cáo, dư nợ hay số thẻ; chỉ in **mã khách** (chuỗi ngẫu nhiên) và các con số tổng.
- Muốn biết mã đó là khách nào: mở `https://vhagency.io.vn/#khach-hang/<mã>`. Các công cụ chạy tay (Điền tháng, Xóa ngày, Tìm khách theo ID tài khoản) cũng ghi khách bằng mã như vậy.
- Thông báo lỗi của Facebook có dãy số dài (mã tài khoản...) sẽ bị che thành "…". Banner lỗi trong web vẫn hiện đầy đủ vì nằm trong dữ liệu riêng của bạn.


## 17. Hoàn tiền cho khách (ngân sách còn thừa)
- Mục Khách hàng, cột **Số dư**: khách còn dư tiền thì có nút **Hoàn tiền**. Trong bảng chi tiêu của khách cũng có nút **Hoàn tiền cho khách**.
- Số gợi ý = số dư trừ chi phí Facebook hôm nay / hôm qua chưa chốt (để khách không bị âm sau khi chốt). Sửa được số tiền, chọn ngày hoàn, ghi chú. Không cho hoàn quá số dư.
- Khoản hoàn ghi vào dòng của ngày hoàn trong bảng chi tiêu, hiện dòng đỏ "Đã hoàn khách −…" dưới ô Khách chuyển khoản. Bấm vào dòng đỏ để sửa hoặc xóa khoản hoàn.
- Số dư, Còn nợ, Dư nợ cuối, Tổng công nợ, Số dư khách nạp tiền và ảnh báo cáo gửi khách tự trừ phần đã hoàn. Ô "Khách chuyển khoản" vẫn giữ đúng số khách đã chuyển; Payment History có mục **Chuyển hoàn cho khách** liệt kê từng khoản hoàn (ngày, khách, số tiền, ghi chú, nút Sửa), lọc theo khách và theo Hôm nay như phần tiền khách chuyển; số tiền khách chuyển không bị trừ phần hoàn.

## 18. Xóa và khôi phục khách
- Mục Khách hàng: bấm biểu tượng thùng rác đỏ ở cuối dòng khách (điện thoại: nút **Xóa**), hoặc nút **Xóa** trong hộp Sửa khách. Hộp xác nhận báo nếu khách còn nợ / còn dư.
- Khách bị xóa chuyển vào **Khách đã xóa (N)** (nút cạnh ô tìm kiếm). Bảng chi tiêu giữ nguyên. Trong lúc đã xóa: không hiện ở danh sách, không tính vào Tổng quan, Thống kê, công nợ, Spend hiện tại, Gửi khách; máy chủ không kéo số Facebook; link chia sẻ ngừng hoạt động.
- Trong Khách đã xóa: **Khôi phục** đưa khách về như cũ (link chia sẻ dùng lại được sau vài phút); **Xóa vĩnh viễn** (bấm 2 lần) xóa hẳn khách và toàn bộ bảng chi tiêu, không lấy lại được.
- Sao lưu (Cài đặt) có cả khách đã xóa.
