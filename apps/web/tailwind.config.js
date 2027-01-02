/**
 * Tailwind's colour names are pointed at NearHome's one palette (see the
 * tokens at the top of :root in globals.css), so every utility class in the
 * app draws from the same set of colours.
 */
const neutral = {
  50: "#fff3ee", 100: "#ffe1d6", 200: "#efe2de", 300: "#e6d3cd", 400: "#a08a95",
  500: "#745f6b", 600: "#745f6b", 700: "#54404c", 800: "#3a2030", 900: "#3a2030", 950: "#3a2030",
};
const pine = {
  50: "#ffe1d6", 100: "#ffe1d6", 200: "#e8b9a8", 300: "#e8b9a8", 400: "#745f6b",
  500: "#745f6b", 600: "#3a2030", 700: "#3a2030", 800: "#3a2030", 900: "#3a2030", 950: "#3a2030",
};
const better = {
  50: "#d6ecd0", 100: "#d6ecd0", 200: "#d6ecd0", 300: "#d6ecd0", 400: "#1e6b34",
  500: "#1e6b34", 600: "#1e6b34", 700: "#1e6b34", 800: "#1e6b34", 900: "#1e6b34", 950: "#1e6b34",
};
const worse = {
  50: "#f3d3c8", 100: "#f3d3c8", 200: "#f3d3c8", 300: "#f3d3c8", 400: "#b3261e",
  500: "#b3261e", 600: "#b3261e", 700: "#b3261e", 800: "#b3261e", 900: "#b3261e", 950: "#b3261e",
};
const warn = {
  50: "#faeeda", 100: "#faeeda", 200: "#faeeda", 300: "#e2a74e", 400: "#e2a74e",
  500: "#a86a12", 600: "#a86a12", 700: "#a86a12", 800: "#a86a12", 900: "#a86a12", 950: "#a86a12",
};

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        white: "#ffffff",
        slate: neutral, gray: neutral, zinc: neutral, neutral, stone: neutral,
        teal: pine, emerald: better, green: better, lime: better, cyan: pine, sky: pine,
        blue: pine, indigo: pine, violet: pine, purple: pine,
        red: worse, rose: worse, pink: worse, orange: warn, amber: warn, yellow: warn,
      },
    },
  },
  plugins: [],
};
