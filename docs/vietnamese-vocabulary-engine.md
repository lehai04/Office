# Vietnamese Word Engine

## Dữ liệu đã nhập

Bản thu thập ngày 04/12/2026 có **86.469 mục từ độc nhất**, **57.787 mục có nghĩa từ nguồn**, **48.393 mục ở trạng thái đã xác minh**, **28.030 mục tin cậy cao** và **10.046 mục bị hạn chế theo nhóm**. Luật mặc định dùng **50.481 mục đúng hai tiếng**. Số đã xác minh tính trên toàn kho, không chỉ từ hai tiếng.

Có **180.397 bản ghi độc nhất theo từng nguồn** trước khi hợp nhất. Đây không phải 180.397 từ khác nhau. Chưa đạt 100.000 mục từ độc nhất; không tạo từ để bù số lượng. Số liệu máy đọc được, hash bản tải và danh sách nguồn nằm tại `reports/vocabulary-quality.json`; đồ thị thực tế nằm tại `reports/vocabulary-graph.json`.

| Nguồn | Bản ghi trích xuất | Mục độc nhất trong nguồn | Loại do định dạng | Giấy phép / xử lý |
| --- | ---: | ---: | ---: | --- |
| Viet74K / Hồ Ngọc Đức | 73.901 | 71.810 | 705 | GPL-2.0; danh sách từ không có nghĩa |
| VNTK dictionary | 31.327 | 31.099 | 9 | MIT theo repository; giữ provenance từng nghĩa |
| Wiktionary tiếng Việt / Kaikki | 44.871 | 41.001 | 610 | CC BY-SA 4.0; chỉ `lang_code=vi` |
| Vietnamese entries / English Wiktionary | 52.167 | 29.846 | 15.815 | CC BY-SA 4.0; nghĩa tiếng Anh giữ nguyên |
| Hunspell vi-DauMoi | 6.642 | 6.641 | 0 | Danh sách gốc GPLv2 theo README; extension GPLv3+ có notice riêng |

Chênh lệch giữa số trích xuất, số loại và số độc nhất là các bản ghi lặp hoặc cùng mục từ có nhiều nghĩa. Các mục ngoài bảng chữ cái tiếng Việt/Latin được loại khỏi chỉ mục game, ví dụ chữ Hán và ký tự rác. Từ có số tiếng khác hai vẫn được lưu.

Underthesea UVD đã được khảo sát nhưng chưa tự động nhập: card Hugging Face ghi Apache-2.0, repository resources ghi GPL-3.0. Không suy đoán phạm vi cấp phép của từng file. Bộ Việt Hán Tân Từ Điển 1955 đã được khảo sát nhưng chưa nhập trước khi đối chiếu trường mục từ Việt. Không ghép âm đọc Hán tự để tạo từ. Không tìm được bộ phương ngữ/từ láy chuyên biệt có provenance và giấy phép đủ rõ để nhập riêng trong đợt này; các nhãn này được giữ khi nguồn Wiktionary cung cấp.

Wikipedia là nguồn ngữ cảnh, mặc định tắt. Bộ đọc riêng chỉ tạo ứng viên cần xem xét từ tiêu đề; không chấp nhận các cặp tiếng bất kỳ trong câu văn. Các nguồn phát hiện thêm nằm trong danh sách cần khảo sát, không tự trở thành nguồn tin cậy. Tác vụ tìm nguồn thật đã tìm thấy 5 dataset Hugging Face; GitHub search trả 403 và lỗi được báo lại.

## Cấu trúc và lưu trữ

- `server/word-chain/vocabulary/core.ts`: mô hình mục từ, bằng chứng, kiểm duyệt, phiên bản, truy vấn, thống kê.
- `normalize.ts`: UTF-8/NFC, khoảng trắng, chữ thường, giữ nguyên dấu; ánh xạ vị trí dấu cũ/mới, không bỏ dấu.
- `collect.ts`, `pipeline.ts`, `sources.ts`, `discover.ts`: bộ đọc dữ liệu có nguồn cho phép, checkpoint, ETag/Last-Modified, tìm nguồn mới.
- `sqlite.ts`, `node-store.ts`: SQLite, WAL, transaction, chỉ mục tiếng đầu/tiếng cuối/trạng thái; lịch sử và snapshot lưu riêng, chia chunk để phù hợp Durable Objects.
- `seed-data.js`: dữ liệu nghĩa/nhãn/nguồn thật được xuất từ raw downloads. `game-seed.js`: chỉ mục chơi gọn cùng phiên bản; metadata đầy đủ được nạp riêng khi cần. Không gọi API ngoài để kiểm tra từng lượt.
- `src/services/vocabularyOffline.ts`: IndexedDB cho đề xuất, kiểm duyệt, lịch sử, snapshot và thống kê trên thiết bị. Tác vụ thu thập mạng và lịch tự động chạy trên máy chủ, không giả lập thành công khi offline.
- `src/components/VocabularyCenter.tsx`: tra cứu/phân trang, bảng nguồn, biểu đồ dữ liệu thật, tiến trình, kiểm duyệt và khôi phục.

Node.js cần >=22.13, đã kiểm tra trên Node 24. Máy chủ Node dùng `server/data/vocabulary.sqlite` (hoặc `OFFICE_DATA_DIR`). Phòng chơi giữ cơ chế lưu Office hiện tại. Worker dùng SQLite của Durable Object; không nhập `node:sqlite` vào Worker. Frontend tĩnh giữ dữ liệu trên thiết bị, không đồng bộ giữa các thiết bị.

Worker chỉ đóng gói chỉ mục chơi, tránh nhúng toàn bộ metadata vào gói triển khai. Khi mở trung tâm hoặc chạy thu thập, Worker tải và cache metadata cùng phiên bản từ `OFFICE_VOCABULARY_DATA_URL`; mặc định là `${OFFICE_WEB_ORIGIN}/Office/vocabulary/seed.json.gz`. File này được xuất trong `public/vocabulary/` và đi cùng bản build frontend. Phải phát hành frontend/catalog cùng phiên bản trước Worker. Nếu thiếu hoặc lệch catalog, trung tâm báo lỗi; các lượt chơi vẫn kiểm tra bằng chỉ mục gói sẵn. Node và frontend offline giữ loader metadata cục bộ. Một lượt chơi không gọi loader mạng.

## Quy tắc chất lượng

Một mục có nghĩa từ nguồn từ điển đã cho phép được xác minh; danh sách từ không có nghĩa chỉ đạt tin cậy cao. Điểm tin cậy là điểm quy tắc để sắp xếp kiểm duyệt, không phải xác suất thống kê. Từ hiếm không bị loại vì ít gặp. Các nhóm tên riêng, tiếng lóng, nhạy cảm, thành ngữ bị tách khỏi luật mặc định; miền, từ cổ, thuật ngữ và từ láy được giữ theo nhãn có nguồn. Phân loại chỉ dựa trên nhãn thật và quy tắc có thể kiểm duyệt, không bịa nguồn gốc từ nguyên. Mức phổ biến để `null` khi chưa có dữ liệu.

Nguồn được gom theo lineage: Viet74K và Hunspell cùng Hồ Ngọc Đức; hai bản Wiktionary cùng một nhóm; bản UVD/VNTK có cùng nội dung không được tính thành nhiều bằng chứng độc lập. Cần cập nhật lineage nếu khảo sát phát hiện thêm quan hệ sao chép.

Đề xuất và file import không tự cấp trạng thái đã xác minh hoặc quyền chơi. Nghĩa/URL do người gửi khai báo không được coi là bằng chứng từ điển. Nhiều người nhập cùng một từ không khiến từ được duyệt. Đồng bộ có thể bổ sung dữ liệu thiếu nhưng không ghi đè nghĩa, nhóm, quyền và trạng thái đã được quản trị viên kiểm duyệt. Báo cáo/khiếu nại chờ quyết định; nút xác minh chỉ giải quyết đề xuất đã có căn cứ từ kho tin cậy.

Mỗi ván chốt một phiên bản và lưu snapshot trước khi bắt đầu. Sửa, vô hiệu hóa, đồng bộ hay khôi phục không đổi tập từ của ván đang chạy. Snapshot vẫn dùng được sau khi nâng cấp seed và khởi động lại. Bot và người chơi đều bị kiểm tra đúng phiên bản, không lặp từ, đúng hai tiếng và 20 giây mỗi lượt.

## Vận hành

Mở **Giải Trí → Nối Từ Mây Hồng → Mở trung tâm từ vựng** ở cuối màn hình. Mọi thành viên được tra cứu và gửi đề xuất. Trên máy chủ, thêm ID người quản trị vào `OFFICE_VOCABULARY_ADMIN_IDS`, phân cách bằng dấu phẩy, rồi khởi động lại. ID tài khoản hiện trên trung tâm với người chưa có quyền. Với Worker, đặt biến cùng tên trong cấu hình môi trường Worker. Không dùng tiền tố `VITE_`, không cấp quyền dựa vào biệt danh hay chủ phòng game. Bản chỉ chạy trên thiết bị cho phép quản lý kho cục bộ của thiết bị đó.

```powershell
npm run vocabulary:sync
npm run vocabulary:sync -- --sources=wiktionary-vi,vntk
npm run vocabulary:sync -- --discover
npm run vocabulary:sync -- --offline --sources=hunspell
npm run vocabulary:sync -- --publish
npm run vocabulary:report
npm run vocabulary:analyze
```

CLI giữ raw cache trong `server/word-chain/data/raw/` (không đưa vào Git), lưu `.partial` và validator, hỗ trợ HTTP Range/If-Range nếu nguồn cho phép. Pipeline có checkpoint theo bản ghi đã áp dụng; khi bị gián đoạn chạy lại để tiếp tục. HTTP 304 chỉ được dùng khi lần đồng bộ trước đã hoàn tất, không bỏ qua phần chưa nhập. Không tải lại nguồn hoàn tất nếu ETag/Last-Modified không đổi. Nguồn không hỗ trợ validator có thể phải tải lại để đối chiếu.

`--publish` xuất lại cả metadata và chỉ mục chơi từ raw cache hiện có; khởi động lại/build lại để phát hành seed đó. Với cập nhật trên máy chủ, từ đã xác minh sau sync có hiệu lực từ ván mới ngay mà không cần publish frontend. Raw nguồn thiếu không được âm thầm bỏ trong quá trình xuất bản. Import UI nhận JSON theo lô nhỏ và giữ mục mới ở hàng chờ. Export giữ trạng thái, nguồn và giấy phép; xuất bị hủy nếu phiên bản thay đổi giữa các trang.

Lịch cập nhật mặc định tắt. Quản trị viên có thể bật chu kỳ 1–168 giờ trong Nguồn & đồng bộ. Node có ticker mỗi phút; Worker dùng alarm hiện có. Máy chủ cần đang hoạt động. Tác vụ thu thập chạy độc lập và hiển thị tiến trình/lỗi. “Học thêm” ưu tiên nguồn có giải nghĩa và các tiếng ít đáp án trong từng lô nhập; không tự ghép tiếng để bù nhánh trống.

Khôi phục tạo revision mới và không xóa lịch sử. SQLite lưu thay đổi theo transaction; sao lưu cơ sở dữ liệu bằng công cụ backup SQLite khi triển khai, không chỉ copy file chính lúc WAL đang ghi.

## Bot và đồ thị

Bot tăng một cấp mỗi 20 từ đúng của cả hai bên, tối đa cấp 6. Cấp 1 ưu tiên từ có metadata thông dụng và nhiều đáp án; cấp 2 chọn trong kho thông dụng; cấp 3–4 giảm không gian đáp án và dùng kho nâng cao; cấp 5–6 xét ba lớp nước đi với ngân sách số nhánh hữu hạn. Cấp 6 được xét toàn bộ kho cho phép trước khi chọn nhánh tìm kiếm. Đây là tìm kiếm giới hạn tài nguyên, không phải chứng minh nước đi tối ưu tuyệt đối.

Sau ván, hệ thống ghi tần suất từ, lượt dùng của bot/người, số thắng của người sử dụng từ và những lượt bí dẫn tới mất lượt/thua. Mỗi ván được ghi một lần theo ID ván; bot dùng tỷ lệ thắng đã làm trơn khi so chiến thuật. Không có bước tự huấn luyện mô hình AI.

Đồ thị mặc định có **7.485 node**, **50.481 cạnh** và **3.343 cạnh không có nước tiếp**. Hệ thống lập chỉ mục cạnh vào/ra, tìm nhánh ít đáp án, vòng lặp và một chuỗi dài thực tế. Chuỗi tìm được là cận dưới, không tuyên bố là chuỗi dài nhất toàn đồ thị. Không loại từ hợp lệ ở ngõ cụt.

## Kiểm tra

```powershell
npm run build
npm run test:vocabulary
npm run test:vocabulary:api
npx tsx scripts/verify-word-chain-solo.ts
npx tsx scripts/verify-word-chain-two-syllables.ts
npx tsx scripts/verify-word-chain-modes.ts
npx tsx scripts/verify-word-chain-exit.ts
npx tsx scripts/verify-word-chain.ts
```

Các script kiểm thử dùng SQLite/thư mục tạm riêng. Kiểm tra Unicode, bỏ ký tự rác, giữ dấu, nguồn/lineage, quyền quản trị, quyền bot/người tách biệt, snapshot ván cũ, đề xuất không được tự duyệt, bảo vệ kiểm duyệt thủ công, parser streaming, đồng bộ không đổi/lỗi, đồ thị, thống kê không ghi hai lần, mở lại SQLite và rollback.

Giao diện đã được kiểm tra trên máy chủ thử riêng: đăng nhập Office, mở game/trung tâm, tìm “đỏ au”, xem nghĩa/nguồn, phân tích đồ thị và gửi yêu cầu kiểm duyệt. Worker được kiểm tra đóng gói bằng `wrangler deploy --dry-run`, không triển khai lên production.

## Attribution

- Hồ Ngọc Đức / [duyet/vietnamese-wordlist](https://github.com/duyet/vietnamese-wordlist), GPL-2.0; bản giấy phép có tại `server/word-chain/DICTIONARY-LICENSE`.
- [VNTK dictionary](https://github.com/vntk/dictionary), copyright 2017 Vietnamese Natural Language Processing, MIT; bản đầy đủ `LICENSE-VNTK-MIT.txt`.
- Wiktionary contributors; Tatu Ylonen / [Kaikki](https://kaikki.org/viwiktionary/rawdata.html), Wiktextract, CC BY-SA 4.0; `LICENSE-CC-BY-SA-4.0.txt`. Dữ liệu đã lọc tiếng Việt/Latin, chuẩn hóa NFC/chữ thường/khoảng trắng, hợp nhất mục từ và giữ liên kết gốc, nghĩa/nhãn/ví dụ từ nguồn. Không dịch hoặc tạo nghĩa mới.
- [Hunspell vi](https://github.com/1ec5/hunspell-vi), Ivan Garcia, Nguyễn Xuân Minh, Hồ Ngọc Đức; README ghi danh sách gốc GPLv2. Có `README-HUNSPELL-en.txt`, `README-HUNSPELL-vi.txt`, `NOTICE-HUNSPELL.txt` và bản GPL-3.0 cho notice phần mở rộng. Không nhập quy tắc affix.

Mỗi nghĩa được giữ trong bằng chứng nguồn của nó. Export không xóa provenance hoặc gán một giấy phép chung cho toàn bộ nguồn. Các nguồn chưa chốt quyền dữ liệu không được nhập tự động.

Đã chạy đồng bộ Hunspell thật hai lần: lần đầu xử lý 6.642 bản ghi, thêm 0 mục mới; lần tiếp theo nhận nguồn không đổi và xử lý 0 bản ghi. Không tăng số lượng bằng bản sao. Gói Worker sau khi tách metadata khoảng 1,4 MiB gzip; catalog đầy đủ được phân phối như tài nguyên tĩnh riêng.

Đã kiểm tra bản tĩnh không có API với phản hồi 405 giống GitHub Pages: tạo ván solo 20 giây, mở kho metadata, lưu kiểm duyệt “đỏ au” trong IndexedDB rồi tải lại trang; revision và lịch sử vẫn còn. Tài khoản và dữ liệu kiểm thử tách khỏi dữ liệu máy chủ thật.

## Điều kiện thắng thua hiện hành

Hết 20 giây chưa nối được từ hoặc chọn “Bí từ” là thua ngay. Solo/phòng hai người kết thúc ngay và đối thủ thắng, bất kể điểm số. Phòng nhiều người loại người thua ngay; người cuối cùng còn lại thắng. Không còn ba lượt sống hay điều kiện đạt 100 điểm. Kiểm tra bằng `npx tsx scripts/verify-word-chain-win-loss.ts`.
