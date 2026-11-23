import React, { useEffect, useState } from 'react';

export default function Showcase({
  visualMode,       // 'HIDDEN' | 'SHOWCASE_OPEN' | 'IMAGE_EXPANDED'
  visualData,       // { product, image, request_id, state_version, session_id }
  onAck,            // (ackObj) => void
  onNack,           // (nackObj) => void
  onClose,          // () => void
  onExpand,         // () => void
  onBackToShowcase  // () => void
}) {
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);

  const product = visualData?.product;
  const image = visualData?.image;
  const hasImage = Boolean(image && image.is_available && image.url);

  // Preload and verify image on change
  useEffect(() => {
    if (!visualData || !hasImage || !image?.url) {
      // If there is no image asset for this product, ACK immediately so metadata can display
      if (visualData?.request_id) {
        onAck({
          type: 'visual_ack',
          request_id: visualData.request_id,
          state_version: visualData.state_version,
          session_id: visualData.session_id,
          status: 'no_image_metadata_only'
        });
      }
      setImgLoaded(false);
      setImgError(false);
      return;
    }

    setImgLoaded(false);
    setImgError(false);

    const img = new Image();
    img.src = image.url;

    img.onload = () => {
      setImgLoaded(true);
      setImgError(false);
      onAck({
        type: 'visual_ack',
        request_id: visualData.request_id,
        state_version: visualData.state_version,
        session_id: visualData.session_id,
        status: 'loaded'
      });
    };

    img.onerror = (err) => {
      setImgLoaded(false);
      setImgError(true);
      onNack({
        type: 'visual_nack',
        request_id: visualData.request_id,
        state_version: visualData.state_version,
        session_id: visualData.session_id,
        error: 'Image load failed'
      });
    };
  }, [visualData?.request_id, visualData?.image?.url]);

  if (visualMode === 'HIDDEN' || !product) {
    return null;
  }

  const isExpanded = visualMode === 'IMAGE_EXPANDED';

  return (
    <div className={`showcase-container ${isExpanded ? 'mode-expanded' : 'mode-split'}`}>
      {/* Top Header / Breadcrumb */}
      <div className="showcase-header">
        <div className="showcase-category-badge">{product.category || 'Product Showcase'}</div>
        <div className="showcase-actions">
          {isExpanded ? (
            <button className="showcase-btn btn-back" onClick={onBackToShowcase} title="Back to split view">
              ← Back to Details
            </button>
          ) : (
            hasImage && imgLoaded && (
              <button className="showcase-btn btn-expand" onClick={onExpand} title="Full screen preview">
                ⤢ Expand View
              </button>
            )
          )}
          <button className="showcase-btn btn-close" onClick={onClose} title="Close showcase">
            ✕ Close
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="showcase-body">
        {/* Visual / Image Section */}
        <div className="showcase-media">
          {hasImage && !imgError ? (
            <div className="showcase-image-wrapper">
              <img
                src={image.url}
                alt={image.title || product.product_name}
                className={`showcase-img ${imgLoaded ? 'loaded' : 'loading'}`}
              />
              {image.title && <div className="showcase-image-caption">{image.title}</div>}
            </div>
          ) : (
            <div className="showcase-no-photo-badge">
              <div className="no-photo-icon">📦</div>
              <h4>{product.product_name}</h4>
              <p className="no-photo-sub">Official Display Sample Available at Stall</p>
              <span className="no-photo-note">Physical specifications verified below</span>
            </div>
          )}
        </div>

        {/* Product Details & Specifications */}
        {!isExpanded && (
          <div className="showcase-details">
            <h2 className="showcase-title">{product.product_name}</h2>
            {product.product_name_urdu && (
              <h3 className="showcase-title-urdu">{product.product_name_urdu}</h3>
            )}

            <div className="showcase-section">
              <span className="showcase-label">Verified Description</span>
              <p className="showcase-desc">{product.verified_description}</p>
            </div>

            {product.verified_description_urdu && (
              <div className="showcase-section urdu-section">
                <span className="showcase-label">مصنوعات کی تفصیل</span>
                <p className="showcase-desc urdu-text">{product.verified_description_urdu}</p>
              </div>
            )}

            <div className="showcase-meta-grid">
              <div className="meta-card">
                <span className="meta-label">Manufacturer</span>
                <span className="meta-value">Mustafa Enterprises</span>
              </div>
              <div className="meta-card">
                <span className="meta-label">Location</span>
                <span className="meta-value">Karachi Expo Centre</span>
              </div>
              <div className="meta-card">
                <span className="meta-label">Export Capability</span>
                <span className="meta-value">OEM / Private Label</span>
              </div>
              <div className="meta-card">
                <span className="meta-label">Sample Status</span>
                <span className="meta-value">Available at Stall</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
