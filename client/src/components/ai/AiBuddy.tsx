'use client';

import React, { useEffect, useState } from 'react';
import { useAiBuddyLook, type AiBuddyLook } from '@/lib/ai/buddyLook';
import './AiBuddy.css';

export interface AiBuddyProps {
  size?: number;
  /** True while a request is in progress (processing bubble). */
  isThinking?: boolean;
  /** True only while output is actively streaming (tokens/SQL draft), not for finished messages. */
  isSpeaking?: boolean;
  /** Draw this look instead of the person's choice (the Settings preview). */
  look?: AiBuddyLook;
}

/**
 * Aicser's AI as a small character drawn from the logo (same drawing as Aicser Desktop's AiBuddy; the chat's AnimatedAIAvatar uses it): a soft three-tone cube in
 * its hexagon, with two eyes. While it works it breathes and lights its three nodes in turn; idle it blinks now and
 * then. One indicator only (no glow, no extra status dot); motion stops when the system asks for less motion.
 */
export const AiBuddy: React.FC<AiBuddyProps> = ({
  size = 40,
  isThinking = false,
  isSpeaking = false,
  look: lookProp,
}) => {
  const working = isThinking || isSpeaking;
  const chosen = useAiBuddyLook();
  const look = lookProp ?? chosen;
  // An answer that just arrived gets one small leap; answers already there when the page opens stay still.
  const [wasWorking, setWasWorking] = useState(working);
  const [landed, setLanded] = useState(false);
  if (working && !wasWorking) setWasWorking(true);
  if (!working && wasWorking) {
    setWasWorking(false);
    setLanded(true);
  }
  useEffect(() => {
    if (!landed) return undefined;
    const timer = window.setTimeout(() => setLanded(false), 1000);
    return () => window.clearTimeout(timer);
  }, [landed]);
  return (
    <svg
      role="img"
      aria-label="Aicser AI"
      viewBox="0 0 40 40"
      width={size}
      height={size}
      data-state={working ? 'working' : landed ? 'landed' : 'idle'}
      data-look={look}
      className="ai-buddy"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <polygon points="20,3 34.7,11.5 34.7,28.5 20,37 5.3,28.5 5.3,11.5" className="ai-buddy-hex" strokeWidth="2.4" />
      {look === 'dolphin' ? <Dolphin /> : <Cube />}
    </svg>
  );
};

function Cube() {
  return (
    <g className="ai-buddy-body">
      <polygon points="11,14 20,9 29,14 20,19" className="ai-buddy-face" strokeWidth="1.6" />
      <polygon points="11,14 20,9 29,14 20,19" className="ai-buddy-light" />
      <polygon points="11,14 20,19 20,30 11,25" className="ai-buddy-face" strokeWidth="1.6" />
      <polygon points="29,14 20,19 20,30 29,25" className="ai-buddy-face" strokeWidth="1.6" />
      <polygon points="29,14 20,19 20,30 29,25" className="ai-buddy-shade" />
      <g className="ai-buddy-eyes">
        <ellipse cx="14.4" cy="20.6" rx="1.05" ry="1.5" />
        <ellipse cx="17.4" cy="22.3" rx="1.05" ry="1.5" />
      </g>
      <circle className="ai-buddy-node" cx="11" cy="14" r="1.6" strokeWidth="1" />
      <circle className="ai-buddy-node" cx="20" cy="19" r="1.6" strokeWidth="1" />
      <circle className="ai-buddy-node" cx="29" cy="14" r="1.6" strokeWidth="1" />
    </g>
  );
}

/** Same drawing as Aicser Desktop's dolphin: it swims while working and its bubbles are the three nodes. */
function Dolphin() {
  return (
    <>
      <g className="ai-buddy-body">
        <path d="M18.6 13.4 C18.4 10.6 16.9 8.8 14.6 8.2 C15.8 10.3 16 12.2 15.6 14.2 Z" className="ai-buddy-fin" />
        <path
          d="M9.4 24.4 C7.2 23.2 5.6 24 5.9 26.4 C7.4 25.6 8.6 25.8 9.8 26.8 C9.6 28.4 10.6 29.6 12.2 29.6 C11.6 27.8 11.8 26.4 12.8 25.4 C11.8 24.4 10.6 24 9.4 24.4 Z"
          className="ai-buddy-fin"
        />
        <path
          d="M31.9 19.4 C31.9 16.2 29.6 13.4 25.8 12.6 C20.2 11.4 13.8 14 10.8 19.6 C10 21.2 9.4 22.9 9.2 24.6 C11.2 23.2 13.6 22.6 16.2 22.6 C21.4 22.6 27.2 22.2 31.9 19.4 Z"
          className="ai-buddy-skin"
        />
        <path
          d="M30.6 20.1 C27 21.9 22 22.4 17 22.5 C14.6 22.5 12.4 23 10.6 23.9 C13 21.2 16.6 20.4 20.4 20.4 C24.2 20.4 27.6 20.4 30.6 20.1 Z"
          className="ai-buddy-belly"
        />
        <path d="M19.6 21.6 C19.2 23.7 17.8 25.2 16 25.8 C17.1 24.3 17.6 23 17.7 21.7 Z" className="ai-buddy-fin" />
        <path d="M14.5 15.6 C18.5 13.6 23.5 13.4 27.5 14.7" className="ai-buddy-sheen" strokeWidth="0.8" />
        <g className="ai-buddy-eyes">
          <circle cx="26.6" cy="17.1" r="1.15" />
        </g>
        <circle cx="27" cy="16.7" r="0.35" className="ai-buddy-glint" />
        <path d="M28.7 19.6 Q30.1 20 31.3 19.4" className="ai-buddy-smile" strokeWidth="0.6" />
      </g>
      <circle className="ai-buddy-node" cx="25" cy="10.6" r="1.25" strokeWidth="0.9" />
      <circle className="ai-buddy-node" cx="27.6" cy="8.9" r="1" strokeWidth="0.9" />
      <circle className="ai-buddy-node" cx="29.6" cy="11" r="0.8" strokeWidth="0.9" />
    </>
  );
}
