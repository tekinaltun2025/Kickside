// Tek JSON dosyası: ~/.local/share/sidekick-ai/data.json. Atomik yazar, bozuk dosyayı yedekler.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {emptyData, sanitize} from './model.js';

export class Store {
    constructor(dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai'])) {
        this.dir = dir;
        this.path = GLib.build_filenamev([dir, 'data.json']);
    }

    // {data, recovered}: recovered true ise eski dosya data.json.bozuk olarak saklandı.
    load() {
        const file = Gio.File.new_for_path(this.path);
        if (!file.query_exists(null))
            return {data: emptyData(), recovered: false};

        let data = null;
        try {
            const [, bytes] = file.load_contents(null);
            data = sanitize(JSON.parse(new TextDecoder().decode(bytes)));
        } catch (_e) {
            data = null;
        }
        if (data)
            return {data, recovered: false};

        this._keepBroken(file);
        return {data: emptyData(), recovered: true};
    }

    _keepBroken(file) {
        let dest = Gio.File.new_for_path(`${this.path}.bozuk`);
        for (let i = 1; dest.query_exists(null); i++)
            dest = Gio.File.new_for_path(`${this.path}.bozuk.${i}`);
        try {
            file.move(dest, Gio.FileCopyFlags.NONE, null, null);
        } catch (e) {
            // Taşınamadıysa üzerine yazmamak için yolu değiştirme; çağıran hatayı görür.
            throw new Error(`Bozuk veri dosyası saklanamadı: ${e.message}`);
        }
    }

    save(data) {
        GLib.mkdir_with_parents(this.dir, 0o700);
        const bytes = new TextEncoder().encode(JSON.stringify(data, null, 1));
        Gio.File.new_for_path(this.path).replace_contents(
            bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    }
}
