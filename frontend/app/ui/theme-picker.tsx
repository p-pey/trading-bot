'use client';

import { Icon, type IconName } from './glyph';
import type { Theme } from './theme';

const options: Record<Theme, { label: string; icon: IconName }> = {
  system: { label: 'System', icon: 'monitor' },
  light: { label: 'Light', icon: 'sun' },
  dark: { label: 'Dark', icon: 'moon' },
};
const choices: Theme[] = ['system', 'light', 'dark'];
const menuId = 'color-theme-options';

export function ThemePicker({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (theme: Theme) => void;
}) {
  const selected = options[theme];
  return (
    <>
      <button
        type="button"
        className="theme-picker-trigger"
        data-choice={theme}
        aria-label={`Color theme: ${selected.label}`}
        popoverTarget={menuId}
      >
        <Icon name={selected.icon} />
        <span>{selected.label}</span>
        <Icon name="chevron" className="theme-picker-chevron" />
      </button>
      <div
        id={menuId}
        popover="auto"
        className="theme-picker-menu"
        role="group"
        aria-label="Color theme"
      >
        {choices.map((choice) => (
          <button
            key={choice}
            type="button"
            className="theme-picker-option"
            data-choice={choice}
            aria-pressed={choice === theme}
            popoverTarget={menuId}
            popoverTargetAction="hide"
            onClick={() => onChange(choice)}
          >
            <span className="theme-option-icon">
              <Icon name={options[choice].icon} />
            </span>
            {options[choice].label}
            {choice === theme && <Icon name="check" className="theme-option-check" />}
          </button>
        ))}
      </div>
    </>
  );
}
