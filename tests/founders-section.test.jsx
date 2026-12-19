/** @vitest-environment jsdom */
import React from "react";
globalThis.React = React;
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, it, expect } from "vitest";
import { cleanup, render, screen, fireEvent, within } from "@testing-library/react";
import FoundersSection from "../src/public/components/landing/FoundersSection";

afterEach(cleanup);

// The section is a card grid (one <article> per founder), not a tabbed view.
const cards = () => screen.getAllByRole("article");
const cardOf = (name) => within(screen.getByRole("heading", { name }).closest("article"));

describe("landing founders section", () => {
  it("renders the heading and one card per founder, in order, with no tabs", () => {
    const { container } = render(<FoundersSection />);
    expect(container.querySelector("#founders")).not.toBeNull();
    expect(screen.getByText("Meet the founders")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Built by teachers and engineers/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(cards()).toHaveLength(4);
    const names = cards().map((c) => within(c).getByRole("heading", { level: 3 }).textContent);
    expect(names).toEqual(["Dr Saleem Hadi", "Anuragi Raman", "Deepak Gupta", "Mohd Ahmad"]);
  });

  it("a failed photo is hidden so the initials behind it show", () => {
    render(<FoundersSection />);
    const img = screen.getByAltText(/Dr Saleem Hadi/);
    expect(img).toHaveAttribute("src", "/founders/saleem-hadi.jpg");
    fireEvent.error(img);
    expect(img.style.display).toBe("none");
    expect(cardOf("Dr Saleem Hadi").getByText("SH")).toBeInTheDocument();
    // every card carries its initials, so any photo can fall back
    for (const initials of ["SH", "AR", "DG", "MA"]) expect(screen.getByText(initials)).toBeInTheDocument();
  });

  it("puts Deepak Gupta third, with his experience and expertise laid out", () => {
    render(<FoundersSection />);
    const card = cards()[2];
    expect(card).toHaveTextContent("Deepak Gupta");
    const deepak = cardOf("Deepak Gupta");
    expect(deepak.getByText("Co-Founder – Universal Learning Platform")).toBeInTheDocument();
    expect(card).toHaveTextContent("20 years");
    expect(card).toHaveTextContent("Class 11 & 12");
    expect(card).toHaveTextContent("Mathematics");
    expect(card).toHaveTextContent(/structured test-series design/i);
    expect(card).toHaveTextContent(/conceptual problem-solving/i);
    expect(card).toHaveTextContent(/academic mentoring/i);
    expect(card.querySelectorAll("strong").length).toBeGreaterThan(0);
    expect(screen.getByAltText(/Deepak Gupta/)).toHaveAttribute("src", "/founders/deepak-gupta.jpg");
  });

  it("puts Anuragi Raman second, with his institutes and experience highlighted", () => {
    render(<FoundersSection />);
    const card = cards()[1];
    expect(card).toHaveTextContent("Anuragi Raman");
    const anuragi = cardOf("Anuragi Raman");
    expect(anuragi.getByText("Mentor")).toBeInTheDocument();
    expect(anuragi.getByText("Co-founder & CEO, CollegeDoors")).toBeInTheDocument();
    expect(card).toHaveTextContent("30 years");
    expect(card).toHaveTextContent("IIT Kharagpur");
    expect(card).toHaveTextContent("IIM Ahmedabad");
    expect(card).toHaveTextContent("Studied at");
    const bold = [...card.querySelectorAll("strong")].map((s) => s.textContent);
    expect(bold).toEqual(expect.arrayContaining(["co-founder & CEO of CollegeDoors", "IIT Kharagpur and IIM Ahmedabad"]));
    expect(screen.getByAltText(/Anuragi Raman/)).toHaveAttribute("src", "/founders/anuragi-raman.jpg");
    expect(screen.queryByText("Muhammad Ahmed")).toBeNull();
  });
});
