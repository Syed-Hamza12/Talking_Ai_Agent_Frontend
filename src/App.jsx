import React from 'react';
import RobotExperienceScene from './Robot.jsx';
import SampleCarouselBg from './SampleCarouselBg.jsx';

export default function App() {
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <div className="app-container">
      <div className="main-stage stage-normal">
        <div className="robot-pane">
          <SampleCarouselBg />
          <RobotExperienceScene state="idle" />
        </div>
      </div>

      <header className="top-bar">
        <div className="brand-section">
          <img
            src="/assets/logo.svg"
            alt="Mustafa Enterprises Logo"
            className="brand-logo"
          />
          <div className="brand-titles-wrap">
            <span className="brand-title">MUSTAFA ENTERPRISES</span>
            <span className="brand-badge-pill">GARMENT TRIMS &amp; BELTS</span>
          </div>
          <span className="brand-sub">
            Garment Trims &amp; Belt Manufacturers • Karachi Expo Centre
          </span>
        </div>

        <div className="controls-group">
          <button
            className="ctrl-btn"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen"
          >
            FULLSCREEN
          </button>
        </div>
      </header>
    </div>
  );
}