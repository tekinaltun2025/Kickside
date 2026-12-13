<p align="center">
  <img src="ikon/sidekick-app-512.png" width="96" alt="Sidekick ikonu">
</p>

<h1 align="center">Sidekick</h1>

<p align="center">
  Ubuntu'da saatin yanında duran küçük bir yardımcı.<br>
  Görevler, notlar, mail, takvim ve asistan tek bir kompakt pencerede.
</p>

<p align="center"><a href="README.md">English</a> | <b>Türkçe</b></p>

![Sidekick: görevler, mail, takvim ve asistan sekmeleri](docs/screenshots/overview.png)

Sidekick bir GNOME Shell eklentisidir. Üst çubuğa, saatin hemen yanına tek bir simge ekler. Simgeye basınca kompakt bir pencere aşağı açılır. Başka bir yere tıklayınca ya da Esc'ye basınca kapanır.

Pencerenin içindeki bütün yazılar İngilizcedir.

> **Durum: erken sürüm.** Ubuntu 26.04 ve GNOME Shell 50 (Wayland) üzerinde geliştirildi ve test edildi. Asistan sekmesi şimdilik yalnızca arayüzdür. Ayrıntı için [Durum ve yol haritası](#durum-ve-yol-haritası) bölümüne bakın.

## Neler yapar

**Tasks (Görevler)**
- Eklemek için tek kutu. `Report 16:00 #work tomorrow` yazıp Enter'a basın: saat, etiket ve gün metnin içinden ayrılır.
- Görevler Overdue (gecikmiş), Today (bugün), Tomorrow (yarın) ve sonraki günler olarak gruplanır. Bugünün listesinde sarı bir çizgi şu anki saati gösterir.
- Bir satıra tıklayınca saatini ya da gününü değiştirebilir, hatırlatmayı açıp kapatabilir, görevi silebilirsiniz. Silince Undo (geri al) çıkar.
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
- Yazarak ve konuşarak kullanılan bir sohbet ekranı. Arayüz tamam, ama henüz bir arka uç bağlı değil. Bu yüzden "bağlı değil" yanıtı verir.

**Settings (Ayarlar)**
- Tema: System, Light ya da Dark.
- Google hesabının durumu ve Mail ile Calendar sekmelerini gizleme anahtarları.

## Ekran görüntüleri

| Görevler | Açılmış görev | Not |
|---|---|---|
| <img src="docs/screenshots/tasks.png" width="260" alt="Görev listesi"> | <img src="docs/screenshots/task-expanded.png" width="260" alt="Saat, gün ve hatırlatma denetimleriyle görev satırı"> | <img src="docs/screenshots/note.png" width="260" alt="Onay kutulu bir not"> |

| Mail | Takvim | Ayarlar |
|---|---|---|
| <img src="docs/screenshots/mail.png" width="260" alt="All, Read ve Unread filtreli Mail sekmesi"> | <img src="docs/screenshots/calendar.png" width="260" alt="Takvim sekmesi"> | <img src="docs/screenshots/settings.png" width="260" alt="Ayarlar görünümü"> |

| Asistan | Koyu tema | Koyu tema, mail |
|---|---|---|
| <img src="docs/screenshots/assistant.png" width="260" alt="Asistan sekmesi"> | <img src="docs/screenshots/tasks-dark.png" width="260" alt="Koyu temada görev listesi"> | <img src="docs/screenshots/mail-dark.png" width="260" alt="Koyu temada Mail sekmesi"> |

Ekran görüntüleri otomatik arayüz testinden alındı. Bu test gerçek eklentiyi yalıtılmış bir GNOME Shell içinde örnek veriyle çalıştırır. Gerçek mail ya da takvim içeriği görünmez.

## Gereksinimler

- GNOME Shell 50 (Ubuntu 26.04, Wayland oturumunda geliştirildi).
- Mail ve Takvim için: **Ayarlar → Çevrimiçi Hesaplar** altında eklenmiş, Posta ve Takvim'i açık bir Google hesabı. Geri kalan her şey hesap olmadan çalışır.

## Kurulum

```bash
git clone https://github.com/tekinaltun2025/Kickside.git
cd Kickside/ubuntu-eklenti
./kur.sh
```

`kur.sh` eklentiyi `~/.local/share/gnome-shell/extensions/gorev-not@tekinaltun` altına kopyalar. Etkinleştirmez.

Sonra:

1. Oturumu kapatıp yeniden açın. Wayland'de GNOME Shell yeni eklentileri yalnızca açılışta bulur.
2. Eklentiyi etkinleştirin:

   ```bash
   gnome-extensions enable gorev-not@tekinaltun
   ```

3. Pusula simgesi saatin yanında görünür.

Kapatmak için:

```bash
gnome-extensions disable gorev-not@tekinaltun
```

## Google hesabını bağlama

Sidekick'in kendi giriş ekranı yoktur. Ubuntu'nun **Ayarlar → Çevrimiçi Hesaplar** ekranında eklediğiniz Google hesabını kullanır. Sidekick'te **Settings**'i (dişli) açıp **Connect Google account** düğmesine basarsanız o ekrana gidersiniz.

## Gizlilik

- Görevler ve notlar bilgisayarınızda tek bir dosyada durur: `~/.local/share/gorev-not/data.json`. Diske başka bir şey yazılmaz.
- Sidekick Google parolanızı hiç görmez. Girişi GNOME Çevrimiçi Hesaplar tutar. Sidekick her yenilemede ondan kısa ömürlü bir erişim jetonu ister ve bu jetonu yalnızca bellekte tutar.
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
./tests/integration/run.sh          # IMAP ve takvim istemcileri, yerel sahte sunuculara karşı
./tests/smoke/run.sh /tmp/sk-out    # gerçek arayüzü yalıtılmış, ekransız bir GNOME Shell'de sürer
```

- Arayüz testi kendi ekransız kabuğunu geçici bir ev klasörü ve ayrı bir D-Bus oturumuyla başlatır. Masaüstü oturumunuza dokunmaz. Ekran görüntülerini ve `results.json` dosyasını verdiğiniz klasöre yazar.
- `tests/real/check.sh` mail ve takvim istemcilerini gerçek Google hesabınıza karşı çalıştırır. Yalnızca sayı yazdırır, içerik yazdırmaz.
- `stylesheet.css` üretilen bir dosyadır. `tools/stylesheet.tpl.css` dosyasını düzenleyin, sonra `python3 tools/gen-css.py` çalıştırın.

### Klasör yapısı

| Yol | İçinde ne var |
|---|---|
| `ubuntu-eklenti/gorev-not@tekinaltun/` | Eklenti: `lib/` (kabuktan bağımsız mantık), `ui/` (pencere ve görünümler), `icons/` |
| `ubuntu-eklenti/tests/` | Birim, bağlantı, arayüz ve gerçek hesap testleri |
| `ubuntu-eklenti/kur.sh` | Kurulum betiği |
| `mockup/` | Tıklanabilir HTML tasarım taslağı ve görüntüleri |
| `ikon/` | İkonun kaynağı ve dışa aktarılmış sürümleri |
| `docs/screenshots/` | Bu README'de kullanılan ekran görüntüleri |

`gorev-not`, projenin adı Sidekick olmadan önceki çalışma adıdır.

## Durum ve yol haritası

Bugün çalışanlar:
- Görevler, notlar, hatırlatmalar, arama, temalar.
- GNOME Çevrimiçi Hesaplar üzerinden Gmail (yalnızca okuma) ve Google Takvim.

Henüz yapılmayanlar:
- **Asistanın arka ucu.** Sohbet ve ses arayüzü var, ama henüz yanıt veren bir şey yok.
- **Diğer platformlar.** Windows, macOS ve Android sürümleri planlanıyor. Arayüzleri ayrıca yazılacak, veri biçiminin aynı kalması hedefleniyor.

Bilinen kısıtlar:
- Bir görevin adı oluşturulduktan sonra değiştirilemez.
- Mail sekmesi en yeni 25 maili ve en yeni 20 okunmamış maili gösterir.
- Maili tarayıcıda açan bağlantı henüz gerçek bir masaüstünde denenmedi.
- Eklenti şimdiye kadar çoğunlukla yalıtılmış bir kabukta, otomatik testlerle çalıştırıldı. Gerçek masaüstünde günlük kullanım yeni başlıyor, pürüzler çıkabilir.

## Lisans

Henüz bir lisans seçilmedi.
