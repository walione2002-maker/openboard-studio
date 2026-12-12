import React from 'react';
import type { ShapeKind } from '@openboard/shared';

interface ShapeSvgProps {
  kind: ShapeKind;
  width: number;
  height: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle: 'solid' | 'dashed' | 'dotted';
}

export const ShapeSvg: React.FC<ShapeSvgProps> = ({
  kind,
  width,
  height,
  fill,
  stroke,
  strokeWidth,
  strokeStyle,
}) => {
  const dash = strokeStyle === 'dashed' ? '8 5' : strokeStyle === 'dotted' ? '2 4' : undefined;
  const pad = strokeWidth + 2;
  const w = Math.max(10, width - pad * 2);
  const h = Math.max(10, height - pad * 2);

  if (kind === 'circle') {
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <ellipse cx={width / 2} cy={height / 2} rx={w / 2} ry={h / 2} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={dash} />
      </svg>
    );
  }
  if (kind === 'diamond') {
    const pts = `${width / 2},${pad} ${width - pad},${height / 2} ${width / 2},${height - pad} ${pad},${height / 2}`;
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={dash} />
      </svg>
    );
  }
  if (kind === 'triangle') {
    const pts = `${width / 2},${pad} ${width - pad},${height - pad} ${pad},${height - pad}`;
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={dash} />
      </svg>
    );
  }
  if (kind === 'hexagon') {
    const x1 = pad + w * 0.22;
    const x2 = pad + w * 0.78;
    const pts = `${x1},${pad} ${x2},${pad} ${width - pad},${height / 2} ${x2},${height - pad} ${x1},${height - pad} ${pad},${height / 2}`;
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={dash} />
      </svg>
    );
  }
  if (kind === 'parallelogram') {
    const skew = Math.min(28, w * 0.18);
    const pts = `${pad + skew},${pad} ${width - pad},${pad} ${width - pad - skew},${height - pad} ${pad},${height - pad}`;
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <polygon points={pts} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={dash} />
      </svg>
    );
  }
  if (kind === 'cylinder') {
    const ry = Math.min(16, h * 0.2);
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <path
          d={`M ${pad} ${pad + ry} L ${pad} ${height - pad - ry} A ${w / 2} ${ry} 0 0 0 ${width - pad} ${height - pad - ry} L ${width - pad} ${pad + ry} Z`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
        <ellipse cx={width / 2} cy={pad + ry} rx={w / 2} ry={ry} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      </svg>
    );
  }
  if (kind === 'cloud') {
    return (
      <svg viewBox="0 0 160 100" preserveAspectRatio="none" width={width} height={height} className="absolute inset-0 pointer-events-none">
        <path
          d="M36 82 H126 C142 82 152 71 152 57 C152 44 142 35 129 34 C124 18 109 8 90 8 C72 8 56 19 52 36 C49 35 45 34 40 34 C22 34 10 46 10 60 C10 73 22 82 36 82 Z"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth * 1.4}
        />
      </svg>
    );
  }
  if (kind === 'queue') {
    const rx = Math.min(14, w * 0.12);
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <rect x={pad} y={pad} width={w} height={h} rx={rx} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1={pad + w * 0.25} y1={pad} x2={pad + w * 0.25} y2={height - pad} stroke={stroke} strokeWidth={1.5} opacity={0.45} />
        <line x1={pad + w * 0.75} y1={pad} x2={pad + w * 0.75} y2={height - pad} stroke={stroke} strokeWidth={1.5} opacity={0.45} />
      </svg>
    );
  }
  if (kind === 'server' || kind === 'api_gateway') {
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <rect x={pad} y={pad} width={w} height={h} rx={10} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={dash} />
        <circle cx={pad + 14} cy={pad + 14} r={3.5} fill={stroke} />
        <circle cx={pad + 26} cy={pad + 14} r={3.5} fill={stroke} opacity={0.45} />
        {kind === 'api_gateway' && (
          <line x1={pad} y1={pad + 26} x2={width - pad} y2={pad + 26} stroke={stroke} strokeWidth={1.2} opacity={0.4} />
        )}
      </svg>
    );
  }
  if (kind === 'document') {
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <path
          d={`M ${pad} ${pad} H ${width - pad} V ${height - pad - 14} Q ${width * 0.72} ${height - pad - 28} ${width / 2} ${height - pad - 12} T ${pad} ${height - pad - 14} Z`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      </svg>
    );
  }
  if (kind === 'actor') {
    return (
      <svg viewBox="0 0 100 100" width={width} height={height} className="absolute inset-0 pointer-events-none">
        <rect x="2" y="2" width="96" height="96" rx="12" fill={fill} stroke={stroke} strokeWidth={2} />
        <circle cx="50" cy="24" r="10" fill="none" stroke={stroke} strokeWidth={3} />
        <line x1="50" y1="34" x2="50" y2="62" stroke={stroke} strokeWidth={3} />
        <line x1="30" y1="45" x2="70" y2="45" stroke={stroke} strokeWidth={3} />
        <line x1="50" y1="62" x2="34" y2="82" stroke={stroke} strokeWidth={3} />
        <line x1="50" y1="62" x2="66" y2="82" stroke={stroke} strokeWidth={3} />
      </svg>
    );
  }
  if (kind === 'wireframe_browser' || kind === 'wireframe_mobile') {
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <rect x={pad} y={pad} width={w} height={h} rx={kind === 'wireframe_mobile' ? 18 : 8} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1={pad} y1={pad + 24} x2={width - pad} y2={pad + 24} stroke={stroke} strokeWidth={1.5} opacity={0.45} />
        <circle cx={pad + 12} cy={pad + 12} r={3} fill="#EF4444" />
        <circle cx={pad + 22} cy={pad + 12} r={3} fill="#F59E0B" />
        <circle cx={pad + 32} cy={pad + 12} r={3} fill="#10B981" />
      </svg>
    );
  }
  if (kind === 'wireframe_toggle') {
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <rect x={pad} y={pad} width={w} height={h} rx={h / 2} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <circle cx={width - pad - h / 2 + 4} cy={height / 2} r={Math.max(4, h / 2 - 6)} fill="#FFFFFF" stroke={stroke} strokeWidth={1.5} />
      </svg>
    );
  }
  if (kind === 'wireframe_chart') {
    return (
      <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
        <rect x={pad} y={pad} width={w} height={h} rx={10} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <rect x={pad + w * 0.15} y={pad + h * 0.52} width={w * 0.14} height={h * 0.34} rx={3} fill={stroke} opacity={0.35} />
        <rect x={pad + w * 0.38} y={pad + h * 0.35} width={w * 0.14} height={h * 0.51} rx={3} fill={stroke} opacity={0.55} />
        <rect x={pad + w * 0.61} y={pad + h * 0.22} width={w * 0.14} height={h * 0.64} rx={3} fill={stroke} opacity={0.8} />
      </svg>
    );
  }

  const rx =
    kind === 'rounded_rect' || kind === 'wireframe_button' || kind === 'wireframe_modal'
      ? 12
      : kind === 'wireframe_input' || kind === 'wireframe_tabs' || kind === 'wireframe_navbar'
        ? 8
        : kind === 'wireframe_avatar'
          ? 999
          : 4;

  return (
    <svg width={width} height={height} className="absolute inset-0 pointer-events-none">
      <rect x={pad} y={pad} width={w} height={h} rx={rx} fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeDasharray={dash} />
    </svg>
  );
};
