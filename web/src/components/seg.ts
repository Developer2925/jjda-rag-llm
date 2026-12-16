// Neutral segmented control: selected segment is raised, never accent-tinted.
export const SEG =
  "h-8 min-w-0 rounded-md! bg-transparent px-3 text-[13px] text-default-foreground data-[selected=true]:bg-surface data-[selected=true]:text-foreground";

export const SEG_ICON = SEG.replace("px-3", "w-9 px-0");
