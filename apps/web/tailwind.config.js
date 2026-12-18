/**
 * Tailwind's colour names are pointed at NearHome's one palette (see the
 * tokens at the top of :root in globals.css), so every utility class in the
 * app draws from the same set of colours.
 */
const neutral = {
  50: "#f3f0e6", 100: "#e9e6d9", 200: "#e3e1da", 300: "#d4d4c7", 400: "#8f948c",
  500: "#586761", 600: "#586761", 700: "#3d4c48", 800: "#182e2b", 900: "#182e2b", 950: "#182e2b",
};
const pine = {
  50: "#e2ebe2", 100: "#e2ebe2", 200: "#bfd0c0", 300: "#bfd0c0", 400: "#3f7a6c",
  500: "#3f7a6c", 600: "#174d45", 700: "#174d45", 800: "#0f342e", 900: "#0f342e", 950: "#0f342e",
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
