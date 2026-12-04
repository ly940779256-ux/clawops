/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#071421",
        panel: "#0b2030",
        line: "#27495e",
        accent: "#ff7a45",
      },
    },
  },
  plugins: [],
};
