import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useAutoHideScrollbar } from "../../hooks/useAutoHideScrollbar";
import type { SettingsCopy } from "../settings-copy";
import { groupOfPage, settingsGroups, type SettingsPageId } from "./settings-registry";
import { SettingsPageIcon } from "./settings-icons";
import type { SettingsSearchResult } from "./settings-search";
import { PageNav } from "../PageNavigation";
import { Icon } from "../icons";
import { LiquidGlassSearchField } from "../liquid-glass-search";

interface SettingsNavProps {
  copy: SettingsCopy;
  page: SettingsPageId;
  /** 当前构建里可用的页面(开发工具页只在开发版出现)。 */
  pages: readonly SettingsPageId[];
  onPage: (page: SettingsPageId) => void;
  query: string;
  onQuery: (query: string) => void;
  results: SettingsSearchResult[];
  onPick: (result: SettingsSearchResult) => void;
  searchRef: RefObject<HTMLInputElement | null>;
}

export function SettingsNav({ copy, page, pages, onPage, query, onQuery, results, onPick, searchRef }: SettingsNavProps) {
  const listId = useId();
  const navRef = useRef<HTMLElement>(null);
  useAutoHideScrollbar(navRef);
  const searching = query.trim().length > 0;
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [query]);
  const hasResults = searching && results.length > 0;
  const activeIndex = Math.min(active, results.length - 1);

  const optionId = (index: number) => `${listId}-${index}`;

  return (
    <PageNav className="settings-nav" navRef={navRef} title={copy.title}>
      <LiquidGlassSearchField
        inputRef={searchRef}
        className="settings-search-glass"
        nativeInputClassName="settings-search-input"
        nativeClearClassName="settings-search-clear"
        clearLabel={copy.search.clear}
        size="md"
        renderNative={(input, clear) => <div className="settings-search">
          <Icon name="search" size={14} />
          {input}
          {clear}
        </div>}
        role="combobox"
        aria-label={copy.search.label}
        aria-expanded={hasResults}
        aria-controls={hasResults ? listId : undefined}
        aria-activedescendant={hasResults ? optionId(activeIndex) : undefined}
        placeholder={copy.search.placeholder}
        value={query}
        spellCheck={false}
        autoComplete="off"
        onValueChange={onQuery}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Escape") {
            if (query) {
              event.preventDefault();
              onQuery("");
            }
            return;
          }
          if (!hasResults) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((index) => (Math.min(index, results.length - 1) + 1) % results.length);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => (Math.min(index, results.length - 1) - 1 + results.length) % results.length);
          } else if (event.key === "Enter") {
            event.preventDefault();
            onPick(results[activeIndex]);
          }
        }}
      />

      {searching ? (
        results.length === 0 ? (
          <p className="settings-search-empty" role="status">{copy.search.empty}</p>
        ) : (
          <div className="settings-search-results" id={listId} role="listbox" aria-label={copy.search.results}>
            {results.map((result, index) => {
              const group = groupOfPage(result.entry.page);
              return (
                <button
                  key={result.entry.id}
                  id={optionId(index)}
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  tabIndex={-1}
                  className={`settings-search-result${index === activeIndex ? " active" : ""}`}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => onPick(result)}
                >
                  <span className="settings-search-result-title">{result.entry.title}</span>
                  <span className="settings-search-result-path">
                    {copy.groups[group]} › {result.entry.pageLabel}
                  </span>
                </button>
              );
            })}
          </div>
        )
      ) : (
        settingsGroups.map((group) => {
          const items = group.pages.filter((id) => pages.includes(id));
          if (items.length === 0) return null;
          return (
            <div className="settings-nav-group" key={group.id} role="group" aria-label={copy.groups[group.id]}>
              <div className="settings-nav-group-label" aria-hidden="true">{copy.groups[group.id]}</div>
              {items.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`page-nav-item settings-nav-item${page === id ? " active" : ""}`}
                  aria-current={page === id ? "page" : undefined}
                  onClick={() => onPage(id)}
                >
                  <SettingsPageIcon page={id} />
                  <span>{copy.pages[id].label}</span>
                </button>
              ))}
            </div>
          );
        })
      )}
    </PageNav>
  );
}
