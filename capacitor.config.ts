import type { CapacitorConfig } from "@capacitor/cli";

// No server.url on purpose: the built site ships inside the app.
const config: CapacitorConfig = {
  appId: "com.brainwiseenterprises.app",
  appName: "BrainWise",
  webDir: "dist",
  backgroundColor: "#021F36",
  plugins: {
    SystemBars: { insetsHandling: "css", initialViewportFitValueHint: "cover", style: "DARK" },
    SplashScreen: { backgroundColor: "#021F36", launchShowDuration: 1000 },
  },
};

export default config;
