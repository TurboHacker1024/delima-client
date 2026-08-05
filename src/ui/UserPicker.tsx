"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertCircle, LoaderCircle, Plus, Search, UserRound } from "lucide-react";
import { Avatar } from "./Avatar";
import type { UserDirectoryItemViewModel } from "./types";
import styles from "./DelimaApp.module.css";

interface UserPickerProps {
  label: string;
  placeholder?: string;
  selectedUserIds?: readonly string[];
  onSearchUsers?(query: string): Promise<readonly UserDirectoryItemViewModel[]>;
  onSelect(user: UserDirectoryItemViewModel): void;
}

export function UserPicker({
  label,
  placeholder = "Search by name or @user:server",
  selectedUserIds = [],
  onSearchUsers,
  onSelect,
}: UserPickerProps) {
  const inputId = useId();
  const resultsId = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly UserDirectoryItemViewModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const requestNumber = useRef(0);
  const normalized = query.trim();

  useEffect(() => {
    if (!onSearchUsers || normalized.length < 2) return;
    const currentRequest = ++requestNumber.current;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(undefined);
      void onSearchUsers(normalized)
        .then((nextResults) => {
          if (requestNumber.current === currentRequest) setResults(nextResults);
        })
        .catch(() => {
          if (requestNumber.current === currentRequest) {
            setResults([]);
            setError("User search is temporarily unavailable.");
          }
        })
        .finally(() => {
          if (requestNumber.current === currentRequest) setLoading(false);
        });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [normalized, onSearchUsers]);

  const exactUser = normalized.startsWith("@") && normalized.includes(":")
    ? { userId: normalized }
    : undefined;
  const visibleResults = results.filter((user) => !selectedUserIds.includes(user.userId));

  function select(user: UserDirectoryItemViewModel) {
    onSelect(user);
    setQuery("");
    setResults([]);
  }

  return (
    <div className={styles.userPicker}>
      <label htmlFor={inputId}>{label}</label>
      <div className={styles.userSearchBox}>
        <Search aria-hidden="true" />
        <input
          id={inputId}
          type="search"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          value={query}
          placeholder={placeholder}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setQuery(value);
            if (value.trim().length < 2) {
              requestNumber.current += 1;
              setResults([]);
              setLoading(false);
              setError(undefined);
            }
          }}
        />
        {loading ? <LoaderCircle className={styles.spin} aria-label="Searching" /> : null}
      </div>
      {error ? <p className={styles.pickerError} role="alert"><AlertCircle aria-hidden="true" />{error}</p> : null}
      {normalized.length >= 2 && !loading ? (
        <ul id={resultsId} className={styles.userResults} aria-label={`${label} search results`}>
          {visibleResults.map((user) => (
            <li key={user.userId}>
              <button type="button" onClick={() => select(user)}>
                <Avatar name={user.displayName ?? user.userId} src={user.avatarUrl} size="small" />
                <span><strong>{user.displayName ?? user.userId}</strong>{user.displayName ? <small>{user.userId}</small> : null}</span>
                <Plus aria-hidden="true" />
              </button>
            </li>
          ))}
          {exactUser && !selectedUserIds.includes(exactUser.userId) && !visibleResults.some((user) => user.userId === exactUser.userId) ? (
            <li>
              <button type="button" onClick={() => select(exactUser)}>
                <span className={styles.userFallbackIcon}><UserRound aria-hidden="true" /></span>
                <span><strong>Add account address</strong><small>{exactUser.userId}</small></span>
                <Plus aria-hidden="true" />
              </button>
            </li>
          ) : null}
          {!error && visibleResults.length === 0 && !exactUser ? (
            <li><p className={styles.noUserResults}>No people found. You can enter a full Matrix account address.</p></li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
