/* Help: every topic is complete, and its demo steps match its written steps. */
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import HelpCenter, { HELP_TOPICS } from "./HelpCenter";

const TABS = ["rota", "nonofficial", "codes", "staff", "requests", "smart", "leave", "stats", "settings"];

test("every topic has steps and a demo whose frames point at real steps", () => {
  const ids = new Set();
  HELP_TOPICS.forEach((t) => {
    expect(ids.has(t.id)).toBe(false);
    ids.add(t.id);
    expect(t.title && t.short).toBeTruthy();
    expect(t.steps.length).toBeGreaterThan(1);
    expect(t.demo.length).toBeGreaterThan(1);
    t.demo.forEach((f) => {
      expect(f.s).toBeGreaterThanOrEqual(1);
      expect(f.s).toBeLessThanOrEqual(t.steps.length);
      expect(f.at).toHaveLength(2);
    });
    if (t.open) expect(TABS).toContain(t.open);
  });
});

test("search finds a topic, and a topic page opens with its steps", () => {
  const onOpen = jest.fn();
  render(<HelpCenter onOpen={onOpen} />);
  fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: "holiday" } });
  expect(screen.queryByRole("button", { name: /Invite your staff/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Mark a holiday and give it a name/ }));
  expect(screen.getByText("Press Make non-official.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Open Non-official days/ }));
  expect(onOpen).toHaveBeenCalledWith("nonofficial");
});

test("Jump to lists every topic and opens the one picked", () => {
  render(<HelpCenter onOpen={() => {}} />);
  const jump = screen.getByRole("combobox", { name: /Jump to a help topic/ });
  expect(jump.querySelectorAll("option[value]:not([value=''])")).toHaveLength(HELP_TOPICS.length);
  fireEvent.change(jump, { target: { value: "makemonth" } });
  expect(screen.getByRole("heading", { name: "Build a whole month" })).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: /Jump to a help topic/ }), { target: { value: "posts" } });
  expect(screen.getByRole("heading", { name: "Posts" })).toBeTruthy();
});
