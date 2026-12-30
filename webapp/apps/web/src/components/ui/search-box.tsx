import { type InputHTMLAttributes, useEffect, useRef, useState } from "react";
import { useDebounced } from "@/hooks/use-debounced";
import { Input } from "./input";

interface SearchBoxProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "value" | "onChange" | "type"
  > {
  /** The search currently applied, usually `?q=`. */
  value: string;
  /** Called with the trimmed text 300 ms after typing stops. */
  onSearch: (text: string) => void;
}

/** A list page's search box. It holds the text being typed, so the page and its table do not re-render on every key. */
export function SearchBox({ value, onSearch, ...props }: SearchBoxProps) {
  const [text, setText] = useState(value);
  const debounced = useDebounced(text.trim(), 300);
  // The last search this box reported or was given; a `value` that differs came from elsewhere (Back, a cleared filter).
  const applied = useRef(value);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;
  useEffect(() => {
    if (debounced === applied.current) return;
    applied.current = debounced;
    onSearchRef.current(debounced);
  }, [debounced]);
  useEffect(() => {
    if (value === applied.current) return;
    applied.current = value;
    setText(value);
  }, [value]);
  return (
    <Input
      data-page-search
      type="search"
      maxLength={200}
      {...props}
      value={text}
      onChange={(event) => setText(event.target.value)}
    />
  );
}
