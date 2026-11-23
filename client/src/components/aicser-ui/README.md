# Aicser UI (pilot: Docs, Slides)

The desktop app's design system on the web: shadcn/ui components on Radix with the Aicser tokens, styled by
Tailwind through `tailwind.ui.config.ts` (its own build, `src/styles/aicser-ui.css`). Every class only applies
inside an element with the `aicser-ui` class, so put `<AicserUi>` (scope.tsx) around a page that uses these
components; portals (menus, popovers, tooltips) add the scope themselves. Never mix AntD into these pages.

Copied from aicser-desktop `src/components/ui/` (Tailwind 4) and converted to Tailwind 3 syntax; open/close
animations are left out.

## Migration (AntD → Aicser UI)

One way only, enforced by `src/styles/uiMigration.test.ts`: the number of files importing `antd`, CSS rules that
override `.ant-*`, and `!important` declarations may only go down (lower the baseline in the same commit), and a
folder or file listed in `ANTD_FREE` never gets AntD back.

**Rules**
- Kit inside an AntD page is fine when the kit part carries its own scope: `<AicserUi>` (block) or
  `<AicserUiInline>` (inside a label, cell or sentence). AntD inside a kit page is not.
- Move the most-shared pieces first (they lift every page that uses them), then whole surfaces.
- When a page leaves AntD, delete the CSS that only existed to restyle AntD there; run
  `node scripts/build-ui-css.mjs` (or `npm run ui:css`) and commit `aicser-ui.css`.

**AntD → kit**

| AntD | Kit |
| --- | --- |
| Button | `button` (`variant`: default, outline, ghost, destructive; `size`: sm, icon-sm) |
| Typography Title/Text | plain `h1`–`h3`, `p`, `span` with `text-sm`, `text-muted-foreground`, `font-medium` |
| Space, Row/Col, Flex | Tailwind `flex`/`grid` + `gap-*` |
| Tag, Badge (label) | `badge` · states: `StatusTag` (`@/components/ui/StatusTag`) |
| Input, Input.TextArea | `input`, `textarea` |
| InputNumber | `number-input` |
| Select | `native-select` (short lists) or `combobox` (search, many) |
| Checkbox, Switch, Radio | `checkbox`, `switch`, `radio-group` |
| Tooltip, Popover | `tooltip`, `popover` · an ⓘ: `InfoHint` |
| message, notification | `notify` (`@/lib/ui/notify`, same calls as `message`; already used everywhere) or `toast` from `sonner` |
| Modal.confirm / info / warning | `dialog` (`@/lib/ui/dialog`, same options) · `await confirm()` / `ConfirmButton` (`confirm.tsx`) |
| Modal (a form or viewer), Popconfirm | `dialog` component · `ConfirmButton` |
| Drawer | `sheet` |
| Dropdown, Menu | `dropdown-menu` |
| Tabs, Segmented | `tabs`, `segmented` |
| Table | `table` / `data-table` |
| Form, Form.Item | `field` (`Field`, `FieldLabel`, `FieldDescription`, `FieldError`) |
| Alert | `alert` |
| Empty, Result | `empty` · plan upsell: `UpgradePrompt` |
| Spin | `spinner` (small places) · pages: `PageLoading` · areas: `skeleton` |
| Collapse | `accordion` |
| Descriptions, Statistic | `description-list` (`DescriptionList`, `Stat`) |
| Progress, Steps, Slider, Avatar, Card, Divider | `progress`, `steps`, `slider`, `avatar`, `card`, `separator` |
| Upload (button) | `file-button` |

**Order**: shared foundation, settings, dashboards, data, feed, notebooks, sheets, chat, apps, catalog,
and the other product screens are on the kit. Two files still import `antd`: `ThemeProvider` and
`BrandThemeProvider`. They keep `ConfigProvider` so `antd/dist/reset.css` and the remaining `.ant-*`
stylesheets (including `legacyControls`) stay themed. Remove those providers only after that CSS is gone.
Icons are lucide-react; `@ant-design/icons` is not used in product code.
