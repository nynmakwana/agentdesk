import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import MessageContent from "../components/MessageContent";

describe("MessageContent", () => {
  it("renders bold, italic, inline code, links, and bullet lists safely", () => {
    render(
      <MessageContent
        content={`Order **ORD-001** is *shipped* (\`1Z999\`).\n- Check [UPS](https://nayan-retail.example/help/shipping)\n- ETA: **Tomorrow**`}
      />
    );

    expect(screen.getByText("ORD-001").tagName).toBe("STRONG");
    expect(screen.getByText("shipped").tagName).toBe("EM");
    expect(screen.getByText("1Z999").tagName).toBe("CODE");
    const link = screen.getByRole("link", { name: "UPS" });
    expect(link).toHaveAttribute("href", "https://nayan-retail.example/help/shipping");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("renders angle-bracket http(s) autolinks safely", () => {
    render(
      <MessageContent content="Track at <https://www.ups.com/track?tracknum=1Z999>." />
    );

    const link = screen.getByRole("link", {
      name: "https://www.ups.com/track?tracknum=1Z999",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://www.ups.com/track?tracknum=1Z999"
    );
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("does not execute raw HTML or javascript links", () => {
    const { container } = render(
      <MessageContent content={`<script>alert(1)</script> [bad](javascript:alert(1)) <javascript:alert(1)>`} />
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
  });
});
