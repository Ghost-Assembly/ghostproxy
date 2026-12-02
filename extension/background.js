// Event wiring only; all behavior lives in lib/. Listeners are registered synchronously at the
// top level so Chrome can wake the service worker for any of them.
import { api } from './lib/api.js';
import { renderIcon } from './lib/icon.js';
import {
    HEALTH_ALARM,
    clearDown,
    createCoalescer,
    isRelevantChange,
    markDown,
    refreshBadge,
    toggle,
} from './lib/state.js';

/** @param {() => Promise<unknown>} task */
function run(task) {
    task().catch(error => console.error('ghostproxy:', error));
}

// A switch fires several events in quick succession; overlapping refreshes coalesce.
const coalesced = createCoalescer(() => refreshBadge(api, renderIcon));
const refresh = () => run(coalesced);

api.runtime.onInstalled.addListener(refresh);
api.runtime.onStartup.addListener(refresh);
api.proxy.settings.onChange.addListener(refresh);
api.storage.onChanged.addListener((changes, area) => {
    if (isRelevantChange(changes, area)) refresh();
});

// Chrome reports proxy connection failures; Firefox has no such event, so no down warning there.
api.proxy.onProxyError?.addListener(() => run(() => markDown(api)));

api.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === HEALTH_ALARM) run(() => clearDown(api));
});

api.commands.onCommand.addListener(command => {
    if (command === 'toggle-proxy') run(() => toggle(api));
});
