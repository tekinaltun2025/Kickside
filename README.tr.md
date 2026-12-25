<p align="center">
  <img src="ikon/sidekick-app-512.png" width="96" alt="Sidekick AI ikonu">
</p>

<h1 align="center">Sidekick AI</h1>

<p align="center">
  Ubuntu'da saatin yanında duran küçük bir yardımcı.<br>
  Görevler, notlar, mail, takvim ve Claude destekli bir asistan tek bir kompakt pencerede.
</p>

<p align="center"><a href="README.md">English</a> | <b>Türkçe</b></p>

![Sidekick AI: görevler, asistan ve sohbet sekmeleri](docs/screenshots/overview.png)

Sidekick AI bir GNOME Shell eklentisidir. Üst çubuğa, saatin hemen yanına tek bir simge ekler. Simgeye basınca kompakt bir pencere aşağı açılır. Başka bir yere tıklayınca ya da Esc'ye basınca kapanır.

Pencerenin içindeki bütün yazılar İngilizcedir.

> **Sürüm 2.0.2.** Ubuntu 26.04 ve GNOME Shell 50 (Wayland) üzerinde geliştirildi ve test edildi. Ayrıntı için [Durum ve yol haritası](#durum-ve-yol-haritası) bölümüne bakın.

## 2.0.2'de yeni olanlar

- **Uzun notlar kayar.** Not panelden uzunsa sağda kaydırma çubuğu çıkar; hem okuma hem düzenleme kipinde. Yazarken görünüm imleci takip eder.
- Notun ortasına yazarken imleç artık sona atlamıyor.

## 2.0.1'de yeni olanlar

- **Görev düzenleme.** Görevin adı ve etiketi, alt görevin adı ekledikten sonra da değiştirilebilir.
- Enter'a basmadan yazılan saat artık kaybolmuyor.

## 2.0'da yeni olanlar

- **Claude ile sohbet eden asistan.** Bilgisayarınızda kurulu Claude Code CLI ile konuşur ve sizin kendi Claude girişinizi kullanır. Sohbet başına bir oturum vardır, yanıtlar yazıldıkça akar, **Stop** düğmesi yanıtı keser.
- **Sohbet sekmeleri ve kalıcı sohbetler.** Birkaç konuşmayı yan yana tutabilirsiniz; kaydedilir ve yeniden başlatınca geri gelir.
- **Google Drive yedeği**, `rclone` ile. Yalnızca yükleme: Sidekick AI Drive'ınızdaki hiçbir şeyi okumaz ya da silmez.
- Görevlerin altında **alt görevler**.
- **Daha büyük pencere.** Varsayılan boyut büyüdü, alt köşelerden sürükleyerek yeniden boyutlandırılır.
- Pencerede **kapatma düğmesi** ve Uygulamalar menüsünde kısayol.
- **Oturumu kapatmadan güncelleme.** `kur.sh` her sürümü kendi klasörüne kurar, çalışan eklenti yeni sürüme kendiliğinden geçer.
- **Tasarım cilası:** daha sakin satır düğmeleri, hizalı sütunlar, ince kaydırma çubuğu.

## Neler yapar

**Tasks (Görevler)**
- Eklemek için tek kutu. `Report 16:00 #work tomorrow` yazıp Enter'a basın: saat, etiket ve gün metnin içinden ayrılır.
- Görevler Overdue (gecikmiş), Today (bugün), Tomorrow (yarın) ve sonraki günler olarak gruplanır. Bugünün listesinde sarı bir çizgi şu anki saati gösterir.
- Bir satıra tıklayınca adını, etiketini, saatini ya da gününü değiştirebilir, hatırlatmayı açıp kapatabilir, görevi silebilirsiniz. Silince Undo (geri al) çıkar. Alt görevin adını düzenlemek için adına tıklayın.
- Saati olan görev için bitişten 10 dakika önce hatırlatma gelir. Bildirimde **Done** ve **Snooze 10 min** düğmeleri vardır.
- Simgenin yanındaki sayı, bugün yapılacak ve gecikmiş görevlerin sayısıdır.

**Notes (Notlar)**
- Düz Markdown notlar: başlık, kalın, eğik, satır içi kod, liste ve onay kutusu.
- Nottaki onay kutuları düzenleyiciyi açmadan işaretlenebilir.

**Mail**
- Gmail gelen kutunuz, yalnızca okuma: gönderen, konu ve saat. **All / Read / Unread** filtreleri vardır.
- Bir maile basınca konuşma tarayıcıda açılır.

**Calendar (Takvim)**
- Google Takvim'de işaretli takvimlerinizin etkinlikleri, bugünden yedi gün sonrasına kadar.

**Assistant (Asistan)**
- Yazarak Claude ile sohbet. Açık görevlerinizi ve takvimin önümüzdeki yedi gününü görür; bunlar hakkında yanıt verebilir ya da görev ekleyebilir. Mail ve notlarınızı görmez.
- Sohbet sekmeleri: **+** yeni sohbet açar, **x** kapatır. Sohbetler `chats.json` dosyasına kaydedilir.
- Akan yanıtlar ve **Stop** düğmesi.
- Kişisel, yerel kullanım içindir: asistan sizin kendi Claude girişinizle çalışır. Başkalarına dağıtmayı düşünüyorsanız önce Anthropic'in kullanım şartlarına bakın.

**Settings (Ayarlar)**
- Tema: System, Light ya da Dark.
- Google hesabının durumu ve Mail ile Calendar sekmelerini gizleme anahtarları.
- Google Drive yedeği: aç/kapat anahtarı, son yedek zamanı ve **Back up now** düğmesi.

## Ekran görüntüleri

| Görevler | Açılmış görev | Not |
|---|---|---|
| <img src="docs/screenshots/tasks.png" width="260" alt="Görev listesi"> | <img src="docs/screenshots/task-expanded.png" width="260" alt="Saat, gün ve hatırlatma denetimleriyle görev satırı"> | <img src="docs/screenshots/note.png" width="260" alt="Onay kutulu bir not"> |

| Mail | Takvim | Ayarlar |
|---|---|---|
| <img src="docs/screenshots/mail.png" width="260" alt="All, Read ve Unread filtreli Mail sekmesi"> | <img src="docs/screenshots/calendar.png" width="260" alt="Takvim sekmesi"> | <img src="docs/screenshots/settings.png" width="260" alt="Ayarlar görünümü"> |

| Asistan | Sohbet sekmeleri | Drive yedeği |
|---|---|---|
| <img src="docs/screenshots/assistant.png" width="260" alt="Asistan sekmesi"> | <img src="docs/screenshots/chat-tabs.png" width="260" alt="Sekmeler olarak birkaç sohbet"> | <img src="docs/screenshots/backup.png" width="260" alt="Google Drive yedeği olan Ayarlar"> |

| Koyu tema | Koyu tema, mail |
|---|---|
| <img src="docs/screenshots/tasks-dark.png" width="260" alt="Koyu temada görev listesi"> | <img src="docs/screenshots/mail-dark.png" width="260" alt="Koyu temada Mail sekmesi"> |

Ekran görüntüleri otomatik arayüz testinden alındı. Bu test gerçek eklentiyi yalıtılmış bir GNOME Shell içinde örnek veriyle çalıştırır. Gerçek mail ya da takvim içeriği görünmez.

## Gereksinimler

- GNOME Shell 50 (Ubuntu 26.04, Wayland oturumunda geliştirildi).
- Asistan için: kurulu ve giriş yapılmış Claude Code CLI (`claude`, `/usr/bin/claude` konumunda aranır). Yoksa ya da giriş yapılmamışsa asistan bunu söyler.
- Google Drive yedeği için: `rclone` (`/snap/bin/rclone` konumunda aranır) ve `gdrive` adlı bir Google Drive uzağı. Biri yoksa Ayarlar bunu söyler.
- Mail ve Takvim için: **Ayarlar → Çevrimiçi Hesaplar** altında eklenmiş, Posta ve Takvim'i açık bir Google hesabı. Geri kalan her şey hesap olmadan çalışır.

## Kurulum

```bash
git clone https://github.com/tekinaltun2025/Kickside.git
cd Kickside/ubuntu-eklenti
./kur.sh
```

Eklentinin kimliği `sidekick-ai@tekinaltun`. `kur.sh` her sürümü `~/.local/share/gnome-shell/extensions/sidekick-ai@tekinaltun/versions/<id>/` altına kurar. Eklentiyi etkinleştirmez.

İlk kurulumda, bir kez:

1. Oturumu kapatıp yeniden açın. Wayland'de GNOME Shell yeni eklentileri yalnızca açılışta bulur.
2. Eklentiyi etkinleştirin:

   ```bash
   gnome-extensions enable sidekick-ai@tekinaltun
   ```

3. Simge saatin yanında görünür.

Güncelleme: depoyu çekip `./kur.sh` komutunu yeniden çalıştırın. Çalışan eklenti yeni sürüme kendiliğinden geçer, oturumu kapatmak gerekmez. Yeni sürüm yüklenemezse öncekine döner.

Kapatmak için:

```bash
gnome-extensions disable sidekick-ai@tekinaltun
```

## Google hesabını bağlama

Sidekick AI'ın kendi giriş ekranı yoktur. Ubuntu'nun **Ayarlar → Çevrimiçi Hesaplar** ekranında eklediğiniz Google hesabını kullanır. Sidekick AI'da **Settings**'i (dişli) açıp **Connect Google account** düğmesine basarsanız o ekrana gidersiniz.

## Gizlilik

- Verileriniz `~/.local/share/sidekick-ai/` altında durur: `data.json` (görevler ve notlar), `chats.json` (asistan sohbetleri) ve `backups/` (yerel güvenlik kopyaları).
- **Google Drive yedeği** varsayılan olarak açıktır, Ayarlar'dan kapatılır. Açıkken `data.json` ve `chats.json` kopyaları `rclone` ile kendi Google Drive'ınızdaki "Sidekick AI Backup" klasörüne yüklenir. Yalnızca yükleme yapılır; Drive'daki hiçbir şey okunmaz ya da silinmez.
- **Asistan**, sohbet mesajlarınızı ve bağlam olarak açık görevlerinizi ile takvimin önümüzdeki yedi günlük etkinliklerini Claude Code CLI aracılığıyla Claude'a gönderir. Mail ve notlar gönderilmez.
- Sidekick AI Google parolanızı hiç görmez. Girişi GNOME Çevrimiçi Hesaplar tutar. Sidekick AI her yenilemede ondan kısa ömürlü bir erişim jetonu ister ve bu jetonu yalnızca bellekte tutar. Jetonlar diske yazılmaz.
- Mail, yalnızca okuma yapan IMAP komutlarıyla okunur. Hiçbir şey okundu olarak işaretlenmez, taşınmaz ya da silinmez.
- Mail ve takvim içeriği kaydedilmez, günlüklere yazılmaz.
- Mail ve takvim, pencereyi açtığınızda (veri iki dakikadan eskiyse) ya da yenile düğmesine bastığınızda yenilenir. Arka planda sürekli sorgu yoktur.

## Hızlı ekleme yazımı

| Yazdığınız | Sonuç |
|---|---|
| `Buy milk` | Bugüne bir görev |
| `Report 16:00` | Bugün 16:00, hatırlatma açık |
| `Report 16.00 #work` | Aynısı, `work` etiketiyle |
| `Call the bank tomorrow` | Yarına bir görev (`yarın` da olur) |

## Geliştirme

Her şey `ubuntu-eklenti/` klasöründedir.

```bash
cd ubuntu-eklenti
./tests/unit/run.sh                 # saf mantık, düz gjs
./tests/integration/run.sh          # IMAP, takvim, Claude ve Drive istemcileri, yerel sahtelere karşı
./tests/smoke/run.sh /tmp/sk-out    # gerçek arayüzü yalıtılmış, ekransız bir GNOME Shell'de sürer
```

- Bağlantı ve arayüz testleri `tests/fake/` içindeki sahte `claude` ve `rclone` programlarını kullanır; gerçek Claude'unuza ya da Drive'ınıza dokunmaz.
- Arayüz testi iki kabuk oturumu çalıştırır (ikincisi sohbetlerin ve yedek durumunun yeniden başlatmadan sonra korunduğunu denetler). Her biri kendi ekransız kabuğunu geçici bir ev klasörü ve ayrı bir D-Bus oturumuyla başlatır. Masaüstü oturumunuza dokunmaz. Ekran görüntülerini ve `results.json` dosyasını verdiğiniz klasöre yazar.
- `tests/real/` (`check.sh`, `assistant-check.sh`) **gerçek** Google hesabınızı ve **gerçek** Claude girişinizi kullanır (asistan denetimi gerçek bir mesaj gönderir, kullanımınıza sayılır). `check.sh` yalnızca sayı yazdırır, içerik yazdırmaz.
- `stylesheet.css` üretilen bir dosyadır. `tools/stylesheet.tpl.css` dosyasını düzenleyin, sonra `python3 tools/gen-css.py` çalıştırın.

### Klasör yapısı

| Yol | İçinde ne var |
|---|---|
| `ubuntu-eklenti/sidekick-ai@tekinaltun/` | Eklenti: `extension.js` (yükleyici), `lib/` (kabuktan bağımsız mantık), `ui/` (pencere ve görünümler), `icons/` |
| `ubuntu-eklenti/tests/` | Birim, bağlantı, arayüz ve gerçek hesap testleri; `fake/` sahte `claude` ve `rclone` içerir |
| `ubuntu-eklenti/kur.sh` | Kurulum betiği (sürümlü kurulum) |
| `mockup/` | Tıklanabilir HTML tasarım taslağı ve görüntüleri |
| `ikon/` | İkonun kaynağı ve dışa aktarılmış sürümleri |
| `docs/screenshots/` | Bu README'de kullanılan ekran görüntüleri |

`gorev-not`, projenin eski çalışma adıdır.

## Durum ve yol haritası

Bugün çalışanlar:
- Görevler, alt görevler, notlar, hatırlatmalar, arama, temalar.
- GNOME Çevrimiçi Hesaplar üzerinden Gmail (yalnızca okuma) ve Google Takvim.
- Claude ile asistan sohbeti, sohbet sekmeleri ve kalıcı sohbetler.
- Google Drive yedeği (yalnızca yükleme).

Henüz yapılmayanlar:
- **Asistanın bilgisayar kontrolü** (Cua Driver ile) planlanıyor.
- **Ses arka ucu.** Mikrofon ve sesli yanıt düğmeleri yalnızca arayüzdür.
- **Drive'dan geri yükleme.** Yedek alınır ama geri yükleme düğmesi yok; dosyaları elle geri kopyalayın.
- **Diğer platformlar.** Windows, macOS ve Android sürümleri planlanıyor. Arayüzleri ayrıca yazılacak, veri biçiminin aynı kalması hedefleniyor.

Bilinen kısıtlar:
- rclone'un ortak Google client_id'sinin 2026'da kapatılması bekleniyor. `gdrive` uzağınız için kendi client_id'nizi oluşturmanız gerekebilir.
- Mail sekmesi en yeni 25 maili ve en yeni 20 okunmamış maili gösterir.
- Maili tarayıcıda açan bağlantı henüz gerçek bir masaüstünde denenmedi.
- Eklenti şimdiye kadar çoğunlukla yalıtılmış bir kabukta, otomatik testlerle çalıştırıldı. Gerçek masaüstünde günlük kullanım yeni başlıyor, pürüzler çıkabilir.

## Lisans

Henüz bir lisans seçilmedi.
