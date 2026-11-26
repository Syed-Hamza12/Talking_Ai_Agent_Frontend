import React from 'react';

const ROW_TOP_SAMPLES = [
    { id: 'leather_belts', title: 'Genuine Leather Belts', tag: 'Belts', src: '/samples/leather_belts.jpg' },
    { id: 'reversible_belts', title: 'Reversible Leather Belts', tag: 'Belts', src: '/samples/reversible_belts.jpg' },
    { id: 'fashion_pu_belts', title: "Fashion PU & Girls' Belts", tag: 'Belts', src: '/samples/fashion_pu_belts.jpg' },
    { id: 'webbing_belts', title: 'Webbing Belts & Tape', tag: 'Webbing', src: '/samples/webbing_belts.jpg' },
    { id: 'braided_belts', title: 'Braided & Woven Belts', tag: 'Belts', src: '/samples/braided_belts.jpg' },
    { id: 'suspenders', title: 'Suspenders & Braces', tag: 'Suspenders', src: '/samples/suspenders.jpg' },
];

const ROW_BOTTOM_SAMPLES = [
    { id: 'silicone_drawcords', title: 'Silicone-Dipped Drawcords', tag: 'Drawcords', src: '/samples/silicone_drawcords.jpg' },
    { id: 'metal_tip_drawcords', title: 'Metal-Tip Drawcords & Aglets', tag: 'Drawcords', src: '/samples/metal_tip_drawcords.jpg' },
    { id: 'plastic_tip_drawcords', title: 'Plastic-Tip Drawcords', tag: 'Drawcords', src: '/samples/plastic_tip_drawcords.jpg' },
    { id: 'ribbons', title: 'Ribbons & Twill Tapes', tag: 'Trims', src: '/samples/ribbons.jpg' },
    { id: 'yarn', title: 'Polyester & Cotton Yarn', tag: 'Yarn', src: '/samples/yarn.jpg' },
    { id: 'sewing_thread', title: 'Industrial Sewing Thread', tag: 'Thread', src: '/samples/sewing_thread.jpg' },
];

function SampleCard({ item }) {
    return (
        <div className="sample-card-box">
            <div className="sample-card-img-wrap">
                <img
                    src={item.src}
                    alt={item.title}
                    loading="eager"
                    onError={(e) => {
                        e.currentTarget.style.opacity = '0';
                    }}
                />
            </div>
            <div className="sample-card-meta">
                <span className="sample-card-tag">{item.tag}</span>
                <span className="sample-card-title">{item.title}</span>
            </div>
        </div>
    );
}

function SeamlessRow({ items, speedClass }) {
    // 3 repeats per group (~3,560px wide) x 2 sibling groups = zero empty space on any screen
    const groupItems = [...items, ...items, ...items];

    return (
        <div className="sample-marquee-row">
            <div className={`sample-marquee-track ${speedClass}`}>
                <div className="sample-marquee-group">
                    {groupItems.map((item, idx) => (
                        <SampleCard key={`g1-${item.id}-${idx}`} item={item} />
                    ))}
                </div>
                <div className="sample-marquee-group" aria-hidden="true">
                    {groupItems.map((item, idx) => (
                        <SampleCard key={`g2-${item.id}-${idx}`} item={item} />
                    ))}
                </div>
            </div>
        </div>
    );
}

export default function SampleCarouselBg() {
    return (
        <div className="sample-bg-wall" aria-hidden="true">
            <SeamlessRow items={ROW_TOP_SAMPLES} speedClass="speed-slow" />
            <SeamlessRow items={ROW_BOTTOM_SAMPLES} speedClass="speed-slower" />
        </div>
    );
}