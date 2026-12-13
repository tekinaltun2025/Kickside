import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {App} from './ui/app.js';

export default class SidekickAiExtension extends Extension {
    enable() {
        this._app = new App(this);
    }

    disable() {
        this._app?.destroy();
        this._app = null;
    }
}
