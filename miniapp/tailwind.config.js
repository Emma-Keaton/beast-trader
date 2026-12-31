/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        abyss: "#020617",
        hull: "#0F172A",
        gunmetal: "#1E293B",
        ink: "#F1F5F9",
        fog: "#94A3B8",
        teal: "#14B8A6",
        tealDeep: "#0D9488",
        bull: "#22C55E",
        bear: "#EF4444",
        gold: "#F59E0B",
        violet: "#8B5CF6",
      },
      fontFamily: {
        display: ["Space Grotesk", "sans-serif"],
        ui: ["Inter", "sans-serif"],
        mono: ["JetBrains Mono", "monospace"],
      },
    },
  },
  plugins: [],
};
