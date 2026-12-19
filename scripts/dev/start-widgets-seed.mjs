// 시작 화면의 처음 배치는 시계뿐이다 — 호스트 · 프로젝트 · 셸 위젯을 보는 판은 이 배치를 `aynx:start-widgets` 에 심고 시작한다.
// 값은 `startWidgetLayout(START_WIDGET_KINDS)`(src/lib/start-widgets.ts)의 저장 글자와 같다.
export const ALL_START_WIDGETS = JSON.stringify({
  v: 1,
  widgets: [
    { kind: "clock", x: -128, y: -224, w: 264, h: 136 },
    { kind: "hosts", x: -376, y: -72, w: 240, h: 208 },
    { kind: "projects", x: -120, y: -72, w: 240, h: 208 },
    { kind: "shells", x: 136, y: -72, w: 240, h: 208 },
  ],
});
