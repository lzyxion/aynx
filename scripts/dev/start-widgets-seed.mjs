// 시계와 런처를 둔 기본 배치.
// 값은 `startWidgetLayout(START_WIDGET_KINDS)`(src/lib/start-widgets.ts)의 저장 글자와 같다.
export const ALL_START_WIDGETS = JSON.stringify({
  v: 1,
  widgets: [
    { kind: "clock", x: -128, y: -112, w: 264, h: 136 },
    { kind: "launcher", x: -256, y: 40, w: 520, h: 104 },
  ],
});
