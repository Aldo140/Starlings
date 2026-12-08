import React from 'react';
import { ICONS } from '../constants.tsx';

// Shown after someone shares something that used a flagged word (for example
// crisis language). It never asks them to change what they wrote: their words
// are already with the Starlings team for a caring review. It only makes sure
// they can see where to find support right now.
const CareOptionsCard: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    role="note"
    aria-labelledby="care-options-title"
    className={`text-left bg-[#fdf1ef] border border-[#fbd6d1] rounded-[2rem] p-6 md:p-8 ${className}`}
  >
    <div className="flex items-start gap-4">
      <div className="w-12 h-12 rounded-2xl bg-[#fbd6d1] text-[#e57c6e] flex items-center justify-center flex-shrink-0">
        {ICONS.Heart}
      </div>
      <div className="space-y-3">
        <h3 id="care-options-title" className="text-xl md:text-2xl font-black text-[#1e3a34] italic tracking-tight">
          You deserve support right now.
        </h3>
        <p className="text-gray-600 font-medium leading-relaxed">
          Thank you for trusting us with this. Your words matter, and our team will read them with care. Starlings is not a crisis service, so if things feel heavy right now, please reach out to someone who can help today.
        </p>
        <a
          href="https://www.starlings.ca/community-crisis-lines"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block px-6 py-4 rounded-2xl bg-[#1e3a34] text-white text-center font-black uppercase tracking-widest text-xs hover:bg-[#2d5a52] transition-colors"
        >
          Find Care Options
        </a>
      </div>
    </div>
  </div>
);

export default CareOptionsCard;
