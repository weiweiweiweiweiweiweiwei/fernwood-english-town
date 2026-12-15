# Fernwood 英語小鎮（網頁版）

像素風的小鎮生活遊戲，用英文跟鎮上的人對話。角色會從小長大，AI 會幫你改文法。

這個版本不需要 Claude 帳號：玩家自己填 **Gemini** 和 **ElevenLabs** 的 API 金鑰。

## 玩家怎麼開始

1. 打開遊戲網址，點右上角「設定」。
2. 填入 Gemini API 金鑰（AI 對話、批改、翻譯都靠它）。
3. 想要角色有真人般的聲音，再填 ElevenLabs API 金鑰，並替每個角色選聲音。沒填就用電腦內建語音。
4. 想把進度和聊天紀錄存到雲端，就在設定頁註冊、登入。

金鑰只存在玩家自己的瀏覽器裡，直接送到 Google 和 ElevenLabs，不會上傳到這個網站的資料庫。費用算在玩家自己的金鑰上。

語音輸入（按「說話」）用的是瀏覽器內建的語音辨識，Chrome 和 Edge 可以用。

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.html` | 遊戲本體 |
| `settings.html` | 設定頁：金鑰、模型、角色聲音、帳號、匯入匯出存檔 |
| `platform.js` | 把遊戲需要的功能接到 Gemini、ElevenLabs、瀏覽器語音辨識和 Supabase |
| `config.js` | Supabase 專案網址和公開金鑰 |
| `supabase/schema.sql` | 雲端存檔的資料表和權限規則 |

## 架設雲端存檔（Supabase）

1. 在 Supabase 建立專案，到 SQL Editor 執行 `supabase/schema.sql`。
2. 把專案網址和 publishable key 填進 `config.js`。這兩個值本來就是公開的，資料安全靠資料表的權限規則：每個人只能讀寫自己的資料。
3. 在 Supabase 的 Authentication → URL Configuration，把遊戲網址加進 Site URL / Redirect URLs，註冊驗證信的連結才會回到遊戲。

`config.js` 留空時遊戲照樣能玩，進度只存在玩家的瀏覽器裡。
