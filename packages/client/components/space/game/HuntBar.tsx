import { styled } from "styled-system/jsx";

/** In the corner of the map: what is in the game's window now, the way to it and the way out. */
export const HuntBar = styled("div", {
  base: {
    position: "absolute",
    right: "12px",
    bottom: "12px",
    zIndex: 5,
    maxWidth: "calc(100% - 24px)",
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "8px 10px 8px 14px",
    borderRadius: "12px",
    background: "#0d0c0b",
    color: "#f3efe6",
    fontSize: "0.88em",
    boxShadow:
      "0 8px 28px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(122, 100, 64, 0.45)",
    "& > div:first-child": {
      display: "flex",
      flexDirection: "column",
      minWidth: 0,
      marginRight: "10px",
    },
    "& small": { color: "#d8bd8b" },
    "& button": {
      padding: "7px 12px",
      borderRadius: "8px",
      border: "1px solid rgba(122, 100, 64, 0.7)",
      background: "rgba(255, 255, 255, 0.06)",
      color: "inherit",
      font: "inherit",
      cursor: "pointer",
      whiteSpace: "nowrap",
      "&:hover": { background: "rgba(255, 255, 255, 0.13)" },
      "&:focus-visible": { outline: "2px solid #e6bf7e" },
      "&:disabled": { opacity: 0.55, cursor: "default" },
    },
  },
});
