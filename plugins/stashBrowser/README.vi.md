# Stash Browser

Duyệt StashDB (và mọi stash-box khác đã cấu hình trong Stash, cùng ThePornDB) ngay trong Stash, xem scene nào bạn đã có,
và gửi những scene còn thiếu sang Whisparr v3. Fork của plugin
[missingScenes](https://github.com/carrotwaxr/stash-plugins) của carrotwaxr (MIT). Bản tiếng Anh: [README.md](README.md).

Mở tại `/plugins/stash-browser` trong Stash (plugin cũng thêm nút vào các trang của Stash).

## Tính năng

- **Scenes**: lọc theo văn bản, performer, studio, tag (bất kỳ/tất cả, loại trừ), khoảng ngày và favorites; xem tất cả
  hoặc chỉ scene còn thiếu. Mỗi thẻ có trạng thái: đã có trong thư viện (theo stash ID hoặc fingerprint), trong Whisparr
  (monitored, queued, downloading, stalled, downloaded) hoặc còn thiếu.
- **Performers, Studios, Tags**: duyệt và lọc; mỗi mục có trang riêng liệt kê scene. Mục bạn đã có được đánh dấu, và trang
  performer/studio/tag của Stash có thêm nút **Missing scenes**, mở trang đó ở đây và chỉ hiện scene bạn chưa có.
- **Trang scene**: ảnh, studio, performer, tag, liên kết, fingerprint, và khung Whisparr (chọn quality profile và root
  folder rồi thêm; hoặc xem tiến độ, hủy download, unmonitor, xóa).
- **Gửi sang Whisparr**: một scene, các thẻ đã tick, hoặc **Send all missing** cho bộ lọc hiện tại (có hộp xác nhận, thanh
  tiến độ, hủy được, chạy lại an toàn).
- **Downloads**: Whisparr đang tải, xếp hàng hoặc kẹt gì, tự làm mới mỗi 20 giây.
- **Scraper**: tìm bằng scraper cảnh cộng đồng đã cài trong Stash (Settings > Metadata Providers > Available Scrapers; scraper
  phải hỗ trợ tìm theo tiêu đề), rồi bấm **Find on ...** để tìm scene đó trên stash-box. Scene scrape không có ID stash-box
  nên không gửi thẳng sang Whisparr được.
- Whisparr chỉ biết ID StashDB, nên scene của stash-box khác (JAVStash, FansDB...) không gửi thẳng được. Trang scene đó có
  **Find on StashDB**: tìm cùng scene trên StashDB theo fingerprint file và code studio (khớp chính xác thì hiện luôn form
  gửi), hoặc theo tiêu đề, ngày, độ dài, performer (scene gần giống: bấm **View** để so với scene của bạn trong một hộp thoại,
  không rời trang, rồi gửi từ đó). Scene chưa có trên StashDB thì không gửi được.

## Cài đặt

Trong Stash, mở Settings > Plugins > Available Plugins, mở nguồn **Community (stable)**, tick **Stash Browser** rồi bấm
**Install**. Cài tay: chép thư mục này vào `<config của Stash>/plugins/stashBrowser/`, rồi Settings > Plugins > Reload
plugins.

Yêu cầu: Stash v0.32 (bản dùng để phát triển), Python 3.10 trở lên ở nơi Stash chạy (image Docker chính thức đã có; không
cần gói pip), và ít nhất một stash-box trong Settings > Metadata Providers (nếu chưa có, trang sẽ báo). Whisparr v3 là tùy chọn.

Đừng chạy cùng plugin `missingScenes` gốc (cả hai cùng đăng ký hook `Scene.Update.Post`). Trạng thái của plugin nằm ở
`<config của Stash>/plugin_data/stashBrowser/`.

## Cài đặt plugin (Settings > Plugins)

| Mục | Ý nghĩa |
|---|---|
| Default Stash-Box Endpoint | Nguồn được chọn sẵn; để trống thì dùng stash-box đầu tiên |
| Whisparr URL / API Key | Whisparr v3 (kèm URL base nếu có); để trống để tắt Whisparr |
| Whisparr Quality Profile ID / Root Folder | Mặc định khi thêm scene (trang scene cho chọn riêng từng scene) |
| Whisparr: Skip TLS Verification | Chỉ cho Whisparr HTTPS dùng chứng chỉ tự ký |
| Search on Add | Bắt đầu tìm kiếm khi thêm (tắt: chỉ thêm và monitor, không tự tải) |
| Request Delay / Max Retries | Nghỉ giữa các request tới stash-box và số lần thử lại khi 429/5xx (mặc định 0,5 giây, 3) |
| Answer Cache (seconds) | Giữ câu trả lời của stash-box trên đĩa để lật qua lại không gọi lại (mặc định 300; 0 là tắt) |
| Excluded Tags | ID tag của stash-box bị ẩn khỏi mọi kết quả |
| Favorite Limit | Số favorite tối đa mỗi loại cho bộ lọc favorites (mặc định 100) |
| Ignore Fingerprint Matches | Chỉ tính scene gắn stash ID là đã có |

## Tác vụ và hook

- **Build Fingerprint Index**: tra các scene của bạn chưa có stash ID cho một stash-box (chưa gắn, hoặc gắn ở box khác)
  bằng phash/oshash/md5, để scene khớp được tính là đã có. Lần sau chỉ tra scene mới hoặc đã đổi.
- **Test Whisparr Connection**: kiểm tra URL, API key, phiên bản, root folder, quality profile và ghi lỗi vào log.
- Hook giữ các chỉ mục cục bộ đúng khi stash ID của scene đổi hoặc scene bị xóa.

## Khi có lỗi

- **429 / quá tải**: plugin tự chờ theo `Retry-After`, thử lại tối đa theo Max Retries rồi báo; tăng Request Delay nếu gặp nhiều.
- **API key bị từ chối**: trang báo rõ cần kiểm tra khóa của stash-box trong Stash.
- **Whisparr lỗi hoặc chưa cấu hình**: thẻ vẫn hiển thị, chỉ không có trạng thái Whisparr; chạy Test Whisparr Connection.
- **Hủy và xóa trong Whisparr** cần bấm hai lần; xóa không xóa file đã tải.

Mã nguồn, báo lỗi và tài liệu cho người phát triển:
[github.com/tamvcspk/stash-browser](https://github.com/tamvcspk/stash-browser).
