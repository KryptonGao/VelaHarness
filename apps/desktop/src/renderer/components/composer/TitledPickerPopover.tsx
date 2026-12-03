import type { ReactNode } from "react";

export function TitledPickerPopover({ title, className, children }: {
  title: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <div className={`dock-popover composer-popover up composer-picker ${className}`}>
      <div className="composer-popover-title">{title}</div>
      <div className="picker-options picker-scroll">{children}</div>
    </div>
  );
}
