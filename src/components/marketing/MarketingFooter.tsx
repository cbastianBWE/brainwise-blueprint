import { purchasesEnabled } from "@/lib/platform";
import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import SocialLinks from "@/components/marketing/SocialLinks";
import SubscribeForm from "@/components/marketing/newsletter/SubscribeForm";

const linkStyle: React.CSSProperties = {
  color: "rgba(255,255,255,0.72)",
  textDecoration: "none",
  fontFamily: "'Montserrat', sans-serif",
  fontSize: 13,
  fontWeight: 500,
  display: "block",
  padding: "4px 0",
  transition: "color 140ms",
};

const columnHeading: React.CSSProperties = {
  fontFamily: "'Poppins', sans-serif",
  fontWeight: 600,
  fontSize: 12,
  color: "var(--bw-orange)",
  textTransform: "uppercase",
  letterSpacing: "0.18em",
  marginBottom: 14,
};

export default function MarketingFooter() {
  const [isMobile, setIsMobile] = useState(
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    const onR = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener("resize", onR);
    return () => window.removeEventListener("resize", onR);
  }, []);

  return (
    <footer style={{ background: "var(--bw-navy)", padding: "56px 48px 32px" }}>
      <div style={{ maxWidth: 1200, margin: "0 auto" }}>
        {/* Subscribe banner */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: isMobile ? "1fr" : "1fr 1.2fr",
            gap: isMobile ? 24 : 48,
            alignItems: "center",
            padding: isMobile ? "0 0 32px" : "0 0 48px",
            marginBottom: isMobile ? 32 : 48,
            borderBottom: "1px solid rgba(255,255,255,0.12)",
          }}
        >
          <div>
            <div
              style={{
                fontFamily: "'Poppins', sans-serif",
                fontWeight: 700,
                fontSize: isMobile ? 22 : 26,
                color: "#fff",
                letterSpacing: "-0.01em",
                marginBottom: 8,
              }}
            >
              Join the newsletter
            </div>
            <div
              style={{
                fontFamily: "'Montserrat', sans-serif",
                fontSize: 14,
                color: "rgba(255,255,255,0.7)",
                lineHeight: 1.55,
              }}
            >
              Field notes on behavior change, leadership, and applied neuroscience.
            </div>
          </div>
          <SubscribeForm variant="footer" source="footer_banner" />
        </div>

        {/* Top: wordmark + tagline */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <img src="/brain-icon.png" alt="" style={{ height: 40, width: 40 }} />
            <span
              style={{
                fontFamily: "'Poppins', sans-serif",
                fontWeight: 800,
                fontSize: 18,
                color: "#fff",
                letterSpacing: "-0.01em",
              }}
            >
              BrainWise Enterprises
            </span>
          </div>
          <div
            style={{
              fontFamily: "'Poppins', sans-serif",
              fontWeight: 700,
              fontSize: 11,
              letterSpacing: "0.22em",
              color: "var(--bw-orange)",
              textTransform: "uppercase",
            }}
          >
            Faster Change. More Wins.
          </div>
        </div>

        {/* Middle: legal links + contact */}
        <div
          style={{
            marginTop: 40,
            display: "grid",
            gridTemplateColumns: isMobile ? "1fr" : "repeat(5, 1fr)",
            gap: isMobile ? 32 : 48,
          }}
        >
          <div>
            <div style={columnHeading}>Legal</div>
            <Link to="/privacy" className="bw-footer-link" style={linkStyle}>Privacy Policy</Link>
            <Link to="/terms" className="bw-footer-link" style={linkStyle}>Terms of Service</Link>
            <Link to="/cookies" className="bw-footer-link" style={linkStyle}>Cookies</Link>
            <Link to="/international-privacy" className="bw-footer-link" style={linkStyle}>International Privacy</Link>
            <button
              type="button"
              className="bw-footer-link"
              onClick={() => window.dispatchEvent(new Event("open-cookie-settings"))}
              style={{
                ...linkStyle,
                background: "transparent",
                border: "none",
                cursor: "pointer",
                textAlign: "left",
                width: "100%",
                fontFamily: "'Montserrat', sans-serif",
              }}
            >
              Cookie Settings
            </button>
          </div>
          <div>
            <div style={columnHeading}>Contact</div>
            <div
              style={{
                fontFamily: "'Montserrat', sans-serif",
                fontSize: 13,
                color: "rgba(255,255,255,0.7)",
              }}
            >
              support@brainwiseenterprises.com
            </div>
          </div>
          <div>
            <div style={columnHeading}>Product</div>
            <Link to="/products" className="bw-footer-link" style={linkStyle}>Platform</Link>
            {purchasesEnabled() && <Link to="/pricing" className="bw-footer-link" style={linkStyle}>Pricing</Link>}
          </div>
          <div>
            <div style={columnHeading}>Explore</div>
            <Link to="/about" className="bw-footer-link" style={linkStyle}>About Us</Link>
            <Link to="/find-a-practitioner" className="bw-footer-link" style={linkStyle}>Find a Practitioner</Link>
            <Link to="/newsletter" className="bw-footer-link" style={linkStyle}>Newsletter</Link>
            <Link to="/podcast" className="bw-footer-link" style={linkStyle}>Podcast</Link>
          </div>
          <div>
            <div style={columnHeading}>Follow</div>
            <SocialLinks variant="onDark" ariaLabel="BrainWise social media" />
          </div>
        </div>

        {/* Bottom: copyright */}
        <div
          style={{
            marginTop: 40,
            paddingTop: 24,
            borderTop: "1px solid rgba(255,255,255,0.12)",
            fontFamily: "'Montserrat', sans-serif",
            fontSize: 12,
            color: "rgba(255,255,255,0.5)",
          }}
        >
          © 2026 BrainWise Enterprises.
        </div>
      </div>
    </footer>
  );
}
