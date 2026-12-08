import { describe, expect, it } from 'vitest';
import { createPageStateRecorder } from '../plugin/src/page-state-recorder.js';

// 页面状态记录仪:配置面板开合与关键事件写 %TEMP%/dagu-page-state.json,
// 用于定位「唤出主窗口看到配置页」这类无宿主日志可查的页面侧问题。
describe('pageStateRecorder', () => {
  function makeRecorder(limit = 20) {
    const writes = [];
    const recorder = createPageStateRecorder({
      writer: (name, content) => writes.push({ name, content }),
      limit
    });
    return { recorder, writes };
  }

  it('记录事件并落盘到 dagu-page-state.json', () => {
    const { recorder, writes } = makeRecorder();

    recorder.record('enter', { code: 'screenshot' });
    recorder.record('mode', { mode: 'edit' });

    expect(writes).toHaveLength(2);
    expect(writes[0].name).toBe('dagu-page-state.json');
    const snapshot = JSON.parse(writes[1].content);
    expect(snapshot.events).toHaveLength(2);
    expect(snapshot.events[0]).toMatchObject({ event: 'enter', code: 'screenshot' });
  });

  it('面板开合记录 panelOpen/panelClose 与来源,并维护当前状态', () => {
    const { recorder, writes } = makeRecorder();

    recorder.setPanel(true, 'firstUse');
    expect(recorder.state().panelOpen).toBe(true);
    recorder.setPanel(false, 'setInputMode');
    expect(recorder.state().panelOpen).toBe(false);

    const last = JSON.parse(writes.at(-1).content);
    expect(last.panelOpen).toBe(false);
    expect(last.events.at(-1)).toMatchObject({ event: 'panelClose', source: 'setInputMode' });
    expect(last.events.at(-2)).toMatchObject({ event: 'panelOpen', source: 'firstUse' });
  });

  it('只保留最近 limit 条事件', () => {
    const { recorder } = makeRecorder(3);

    for (let i = 0; i < 5; i += 1) recorder.record(`e${i}`);
    const { events } = recorder.state();

    expect(events.map((entry) => entry.event)).toEqual(['e2', 'e3', 'e4']);
  });

  it('没有 writer(如纯浏览器开发环境)时静默不抛错', () => {
    const recorder = createPageStateRecorder({ writer: undefined });

    expect(() => recorder.record('enter')).not.toThrow();
    expect(() => recorder.setPanel(true, 'firstUse')).not.toThrow();
    expect(recorder.state().panelOpen).toBe(true);
  });
});
