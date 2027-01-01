/** Everything around the bench that is made of text and buttons. */
export const STYLE = `
.lp-bench { position: absolute; inset: 0; overflow: hidden; background: #0a1c3d; color: #eef2f7; font: 600 13px/1.4 "LivePatch Inter", system-ui, sans-serif; user-select: none; }
.lp-bench canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; outline: none; }
.lp-bar { position: absolute; left: 0; right: 0; top: 36px; height: 44px; display: flex; align-items: center; gap: 8px; padding: 0 12px; background: #12161cf2; border-bottom: 1px solid #000; }
.lp-bench button { font: inherit; color: inherit; background: #2a313b; border: 1px solid #3d4653; border-radius: 6px; padding: 5px 12px; cursor: pointer; }
.lp-bench button:hover { background: #38424f; }
.lp-bench button:focus-visible, .lp-bench input:focus-visible, .lp-bench select:focus-visible { outline: 2px solid #8cc4ff; outline-offset: 1px; }
.lp-bench button:disabled { opacity: .4; cursor: default; }
.lp-bench button.lp-main { background: #1f7ae0; border-color: #4a9bf5; color: #fff; }
.lp-status { margin-left: auto; color: #b4bfcc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lp-status.lp-bad { color: #ffb4a8; }
.lp-pop { position: absolute; background: #1a2028; border: 1px solid #3d4653; border-radius: 8px; box-shadow: 0 12px 34px #000a; padding: 8px; display: grid; gap: 4px; z-index: 2; }
.lp-pop > button { text-align: left; background: none; border-color: transparent; }
.lp-pop > button:hover, .lp-pop > button:focus-visible { background: #2f3845; }
.lp-add { left: 12px; top: 88px; width: 250px; }
.lp-add > button { display: grid; grid-template-columns: 14px 1fr; column-gap: 10px; align-items: center; touch-action: none; }
.lp-add i { width: 14px; height: 24px; border-radius: 3px; }
.lp-add small, .lp-pop small { display: block; font-weight: 400; color: #a5b0be; font-size: 12px; }
.lp-jack { width: 340px; max-height: 80%; overflow: auto; gap: 10px; padding: 14px; }
.lp-jack label { display: grid; gap: 4px; }
.lp-bench select, .lp-bench input { font: inherit; color: #fff; background: #0e1217; border: 1px solid #3d4653; border-radius: 6px; padding: 5px 8px; width: 100%; box-sizing: border-box; }
.lp-set { display: grid; gap: 8px; }
.lp-line { display: flex; gap: 6px; }
.lp-line > input { flex: 1; min-width: 0; }
.lp-which { min-width: 52px; }
.lp-app { display: grid; gap: 8px; }
.lp-set .lp-check { display: flex; gap: 8px; align-items: center; }
.lp-set .lp-check > input { width: auto; flex: none; }
.lp-count { display: flex; gap: 8px; align-items: center; }
.lp-count > span { flex: 1; font-weight: 700; }
.lp-count > output { min-width: 22px; text-align: center; }
.lp-channels { display: grid; gap: 6px; padding: 8px; background: #0e1217; border-radius: 6px; }
.lp-row { display: flex; gap: 6px; }
.lp-row > button { flex: 1; }
.lp-bench button[aria-pressed=true] { background: #1f7ae0; border-color: #6db0fa; color: #fff; }
.lp-list { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; max-height: 220px; overflow: auto; }
.lp-list button { padding: 5px 4px; }
.lp-list.lp-named { grid-template-columns: repeat(2, 1fr); max-height: 300px; }
.lp-named button { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 5px 9px; text-align: left; }
.lp-bench .lp-named small { display: inline; color: inherit; opacity: .65; font-weight: 400; font-size: 12px; font-variant-numeric: tabular-nums; }
.lp-bench input.lp-name { position: absolute; width: auto; z-index: 3; text-align: center; border-color: #8cc4ff; }
.lp-ties { display: grid; gap: 6px; margin: -4px; padding: 4px; max-height: 330px; overflow: auto; }
.lp-ties > button { text-align: left; display: flex; justify-content: space-between; gap: 14px; }
.lp-ties > button small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lp-air { display: grid; grid-template-columns: repeat(8, 1fr); gap: 4px; }
.lp-air button { padding: 5px 0; font-variant-numeric: tabular-nums; }
.lp-mates { display: grid; gap: 4px; max-height: 200px; overflow: auto; }
.lp-mates > * { display: flex; align-items: baseline; gap: 10px; text-align: left; }
.lp-mates > div { padding: 2px 10px; }
.lp-mates b { min-width: 18px; }
.lp-mates span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lp-way { display: flex; align-items: center; gap: 8px; min-width: 0; }
.lp-way[hidden] { display: none; }
.lp-way > :not(:last-child)::after { content: '›'; margin-left: 8px; margin-right: -4px; color: #8d99a8; }
.lp-way > button { background: none; border-color: transparent; padding: 5px 4px; color: #9fd0ff; }
.lp-bench > .lp-way { position: absolute; left: 12px; top: 10px; z-index: 1; padding: 4px 12px; border-radius: 8px; background: #12161cd9; }
.lp-ghost { position: absolute; pointer-events: none; padding: 8px 14px; border-radius: 6px; font-weight: 700; color: #fff; transform: translate(-50%, -50%); box-shadow: 0 8px 20px #0008; z-index: 3; }
.lp-say { position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%); max-width: 70%; padding: 9px 16px; border-radius: 8px; background: #12161cf2; border: 1px solid #3d4653; z-index: 1; }
.lp-say > button { margin-left: 14px; }
.lp-told { position: absolute; left: 0; top: 0; padding: 2px 8px; border-radius: 6px; background: #12161cf2; border: 1px solid #3d4653; white-space: nowrap; pointer-events: none; }
.lp-empty { position: absolute; left: 50%; top: 45%; transform: translate(-50%, -50%); text-align: center; display: grid; gap: 14px; justify-items: center; background: #12161cd9; padding: 26px 34px; border-radius: 12px; }
.lp-empty p { margin: 0; max-width: 340px; }
.lp-bench [hidden] { display: none !important; }
`;
