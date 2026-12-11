import { useState } from "react";
import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";

export type SelectMenuOption = { value: string; label: string };

type SelectMenuProps = {
  value?: string;
  defaultValue?: string;
  options: SelectMenuOption[];
  onChange?: (value: string) => void;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  side?: "top" | "bottom";
};

function emptyOptionValue(options: SelectMenuOption[]) {
  let value = "__topolumia_empty_select_value__";
  while (options.some(option => option.value === value)) value += "_";
  return value;
}

export function SelectMenu({
  value,
  defaultValue,
  options,
  onChange,
  ariaLabel,
  className = "",
  disabled = false,
  side = "bottom",
}: SelectMenuProps) {
  const [internalValue, setInternalValue] = useState(
    defaultValue ?? options[0]?.value ?? "",
  );
  const selectedValue = value ?? internalValue;
  const selected = options.find(option => option.value === selectedValue);
  const emptyValue = emptyOptionValue(options);
  const radixValue = selected?.value === "" ? emptyValue : selected?.value ?? "";

  return (
    <div className={`select-menu ${className}`}>
      <Select.Root
        value={radixValue}
        disabled={disabled || options.length === 0}
        onValueChange={next => {
          const nextValue = next === emptyValue ? "" : next;
          if (value === undefined) setInternalValue(nextValue);
          onChange?.(nextValue);
        }}
      >
        <Select.Trigger
          className="select-menu-trigger"
          aria-label={ariaLabel}
        >
          <span className="select-menu-value" title={selected?.label}>
            <Select.Value placeholder="—">{selected?.label}</Select.Value>
          </span>
          <Select.Icon asChild><ChevronDown size={15} aria-hidden="true" /></Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content
            className="select-menu-popover select-menu-floating"
            position="popper"
            side={side}
            align="end"
            sideOffset={6}
            collisionPadding={8}
            aria-label={ariaLabel}
          >
            <Select.Viewport className="select-menu-viewport">
              {options.map(option => {
                const optionValue = option.value === "" ? emptyValue : option.value;
                return (
                  <Select.Item
                    className={`select-menu-option ${option.value === selectedValue ? "is-selected" : ""}`}
                    value={optionValue}
                    textValue={option.label}
                    key={option.value}
                  >
                    <Select.ItemText className="select-menu-item-label">{option.label}</Select.ItemText>
                    <Select.ItemIndicator>
                      <Check size={14} aria-hidden="true" />
                    </Select.ItemIndicator>
                  </Select.Item>
                );
              })}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
