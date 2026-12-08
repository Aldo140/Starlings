import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiService, isValidWebUrl, normalizeUrlInput } from '../services/api.ts';
import { LocationSearchResult, ResourceType } from '../types.ts';
import { HELP_OPTIONS, ICONS, supportsResourceImage } from '../constants.tsx';
import LoadingBar from '../components/LoadingBar.tsx';
import InfoPopover from '../components/InfoPopover.tsx';
import CareOptionsCard from '../components/CareOptionsCard.tsx';

const ShareView: React.FC = () => {
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [shareType, setShareType] = useState<'note' | 'resource'>('note');

  const [formData, setFormData] = useState({
    promptA: '',
    alias: '',
    anonymous: false,
    what_helped: [] as string[],
    otherHelp: '',

    // Resource fields
    resourceTitle: '',
    resourceAuthor: '',
    resourceUrl: '',
    resourceType: ResourceType.WEBSITE,
    resourceDescription: '',
    resourceAlias: '',
    resourceAnonymous: false,
    resourceImageUrl: '',

    citySearch: '',
    selectedLocation: null as LocationSearchResult | null,
  });

  const [locationResults, setLocationResults] = useState<LocationSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  // When a submission uses a flagged word we no longer stop the person or ask
  // them to reword what they shared (Starlings staff feedback, Sep 2026).
  // The submission goes to the moderation sheet marked as flagged, and the
  // thank-you screen gently shows care options.
  const [showCareOptions, setShowCareOptions] = useState(false);
  const selectedCity = formData.selectedLocation
    ? formData.selectedLocation.address.city ||
      formData.selectedLocation.address.town ||
      formData.selectedLocation.address.village ||
      ''
    : '';

  const imageFieldRelevant = supportsResourceImage(formData.resourceType);
  // A meme IS an image — there's no meaningful submission without one.
  // Other image-friendly types (book, publication) treat the photo as a
  // nice-to-have, not a requirement. Mirrors AddResourceView.tsx exactly.
  const imageRequired = formData.resourceType === ResourceType.MEME;

  useEffect(() => {
    const query = formData.citySearch;
    if (query.length < 2 || formData.selectedLocation) {
      if (!formData.selectedLocation) setLocationResults([]);
      return;
    }

    const triggerSearch = async () => {
      const local = await apiService.searchLocation(query);
      if (!formData.selectedLocation) setLocationResults(local);
    };
    triggerSearch();

    const delayDebounceFn = setTimeout(async () => {
      if (query.length >= 3 && !formData.selectedLocation) {
        setIsSearching(true);
        const deep = await apiService.deepSearchLocation(query);
        setLocationResults(prev => {
          const combined = [...prev];
          deep.forEach(d => {
            if (!combined.some(c => c.display_name === d.display_name)) combined.push(d);
          });
          return combined.slice(0, 6);
        });
        setIsSearching(false);
      }
    }, 600);

    return () => clearTimeout(delayDebounceFn);
  }, [formData.citySearch, formData.selectedLocation]);

  const toggleHelpOption = (option: string) => {
    setFormData(prev => ({
      ...prev,
      what_helped: prev.what_helped.includes(option)
        ? prev.what_helped.filter(o => o !== option)
        : [...prev.what_helped, option],
      ...(option === 'Other' && prev.what_helped.includes(option) ? { otherHelp: '' } : {}),
    }));
  };

  const handleLocationSelect = (loc: LocationSearchResult) => {
    setFormData(prev => ({
      ...prev,
      selectedLocation: loc,
      citySearch: loc.display_name
    }));
    setLocationResults([]);
  };

  const isFormValid = () => {
    if (shareType === 'note') {
      return formData.selectedLocation !== null &&
        selectedCity !== '' &&
        formData.promptA.trim() !== '';
    } else {
      // Location is optional for resources — unlike a note, a resource
      // recommendation doesn't need to be tied to a place (e.g. a website,
      // book, or app that anyone anywhere can use).
      return formData.resourceTitle.trim() !== '' &&
        isValidWebUrl(formData.resourceUrl) &&
        formData.resourceDescription.trim().split(/\s+/).filter(Boolean).length <= 500 &&
        (!imageRequired || formData.resourceImageUrl.trim() !== '');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    if (!isFormValid()) {
      if (shareType === 'resource' && formData.resourceUrl.trim() && !isValidWebUrl(formData.resourceUrl)) {
        setErrorMessage('Enter a valid website, such as website.com or https://website.com.');
      }
      return;
    }

    const fullText = shareType === 'note'
      ? `${formData.promptA} ${formData.what_helped.includes('Other') ? formData.otherHelp : ''}`.toLowerCase()
      : `${formData.resourceTitle} ${formData.resourceDescription} ${formData.resourceAuthor}`.toLowerCase();

    const usedFlaggedWord = apiService.hasBannedContent(fullText);

    setIsSubmitting(true);
    let result;

    if (shareType === 'note') {
      const combinedMessage = formData.promptA.trim();
      const helpTags = formData.what_helped
        .filter(option => option !== 'Other')
        .concat(formData.what_helped.includes('Other') && formData.otherHelp.trim()
          ? [formData.otherHelp.trim()]
          : []);

      result = await apiService.submitPost({
        city: selectedCity,
        country: formData.selectedLocation!.address.country,
        lat: parseFloat(formData.selectedLocation!.lat),
        lng: parseFloat(formData.selectedLocation!.lon),
        message: combinedMessage,
        what_helped: helpTags,
        alias: formData.anonymous ? 'Anonymous' : formData.alias?.trim() || undefined
      });
    } else {
      // Resource flow — always writes to Live_Resources via submitResource().
      // A city is optional here (unlike Share a Note): only resources tied
      // to a specific local service need one. When a city IS provided, the
      // city/lat/lng go into the structured resource fields so the
      // moderator can approve one record that appears both on the map and
      // in Map-Based Resources. We never pack resource fields into a
      // message string or call submitPost() — that caused URL flagging and
      // placed records in the wrong sheet.
      const authorInfo = formData.resourceAuthor ? ` | Author: ${formData.resourceAuthor}` : '';
      const recommendedBy = formData.resourceAnonymous ? 'Anonymous' : (formData.resourceAlias || 'Anonymous');
      const combinedDesc = `${authorInfo}\n${formData.resourceDescription} (Recommended by ${recommendedBy})`.trim();

      // Only gate on location support when the user actually attached a
      // location — most resources won't have one, and shouldn't be blocked
      // by a location-feature check that doesn't apply to them.
      if (formData.selectedLocation) {
        const locationSupported = await apiService.supportsResourceLocations();
        if (!locationSupported) {
          setErrorMessage('Adding a city to this resource is temporarily unavailable because location fields have not been enabled in the moderation sheet. You can still submit without a city.');
          setIsSubmitting(false);
          return;
        }
      }

      result = await apiService.submitResource({
        title: formData.resourceTitle,
        url: normalizeUrlInput(formData.resourceUrl),
        type: formData.resourceType,
        description: combinedDesc,
        alias: formData.resourceAnonymous ? 'Anonymous' : formData.resourceAlias?.trim() || undefined,
        category: 'community',
        imageUrl: imageFieldRelevant ? formData.resourceImageUrl.trim() : undefined,
        ...(formData.selectedLocation && {
          city: selectedCity,
          country: formData.selectedLocation.address.country,
          lat: parseFloat(formData.selectedLocation.lat),
          lng: parseFloat(formData.selectedLocation.lon),
        }),
      });
    }

    if (result.success) {
      setShowCareOptions(usedFlaggedWord || ('flagged' in result && result.flagged === true));
      setIsSuccess(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (result.error) {
      setErrorMessage(result.error);
    }
    setIsSubmitting(false);
  };

  if (isSuccess) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-20 text-center animate-reveal">
        <div className="w-20 h-20 bg-[#e8f3f1] rounded-full flex items-center justify-center text-[#448a7d] mx-auto mb-8 shadow-xl">
          <div className="scale-150">{ICONS.ShieldCheck}</div>
        </div>
        <h2 className="text-4xl font-black text-[#1e3a34] mb-4 italic tracking-tight">Submission Received.</h2>
        <p className="text-gray-500 font-medium md:text-lg mb-8 max-w-md mx-auto">
          {shareType === 'note'
            ? "Thank you for sharing your light. Your note has been received and will be treated with care. This community is stronger because you're in it."
            : 'Thank you for recommending a resource. Our team will review it for safety and fit before it appears publicly.'}
        </p>
        {showCareOptions && <CareOptionsCard className="mb-8" />}
        <button
          onClick={() => navigate('/map')}
          className="px-10 py-5 bg-[#1e3a34] text-white rounded-full font-bold text-lg"
        >
          Return to Map
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-12 md:py-24 xl:py-32 max-[400px]:px-4 max-[400px]:py-8 animate-reveal">
      {/* Loading bar — shows during form submission */}
      <LoadingBar isLoading={isSubmitting} className="fixed top-0 left-0 right-0 z-[5001]" />
      <div className="mb-12 md:mb-16 text-center space-y-2">
        <h1 className="text-4xl md:text-6xl max-[400px]:text-3xl font-black text-[#1e3a34] italic tracking-tight">Share your light.</h1>
        <p className="text-gray-500 font-medium md:text-lg">Your note or resource could be the very thing someone needs today.</p>
      </div>

      <div className="flex justify-center mb-8">
        <div className="bg-gray-100 p-1.5 rounded-full flex">
          <button
            onClick={() => setShareType('note')}
            className={`px-6 py-3 rounded-full font-bold text-sm tracking-widest uppercase transition-all ${shareType === 'note' ? 'bg-white shadow-sm text-[#448a7d]' : 'text-gray-400 hover:text-gray-600'}`}
          >
            Share a Note
          </button>
          <button
            onClick={() => setShareType('resource')}
            className={`px-6 py-3 rounded-full font-bold text-sm tracking-widest uppercase transition-all ${shareType === 'resource' ? 'bg-white shadow-sm text-[#448a7d]' : 'text-gray-400 hover:text-gray-600'}`}
          >
            Recommend a Resource
          </button>
        </div>
      </div>

      <div className="bg-white/80 backdrop-blur-xl rounded-[3rem] shadow-[0_30px_60px_-15px_rgba(30,58,52,0.15)] border border-white p-8 md:p-16 max-[400px]:p-6">
        <form onSubmit={handleSubmit} className="space-y-12 md:space-y-16">
          <section className="space-y-4">
            <div className="flex justify-between items-baseline">
              <label htmlFor="citySearch" className="block text-[#1e3a34] font-black text-xl italic">
                {shareType === 'note' ? 'What City are you sharing from?' : 'Does this resource serve a specific city?'}
              </label>
              <span className="text-xs text-gray-400 font-bold uppercase tracking-widest">
                {shareType === 'note' ? 'Required' : 'Optional'}
              </span>
            </div>
            {shareType === 'resource' && (
              <p className="text-sm text-gray-500">
                Only add a city if this is a local, in person service such as a clinic, support group, or community centre. Skip it for websites, books, apps, or other resources anyone can access.
              </p>
            )}
            <div className="relative">
              <input
                id="citySearch"
                ref={searchInputRef}
                type="text"
                autoComplete="off"
                placeholder="City name..."
                className="w-full px-8 py-6 bg-gray-50 border-2 border-transparent focus:border-[#448a7d]/30 rounded-[1.5rem] text-xl font-medium text-[#1e3a34] focus:outline-none focus:bg-white transition-all shadow-inner shadow-gray-200/50"
                value={formData.citySearch}
                onChange={(e) => setFormData(prev => ({ ...prev, citySearch: e.target.value, selectedLocation: null }))}
              />
              {locationResults.length > 0 && (
                <div className="absolute top-full left-0 right-0 bg-white border border-gray-100 mt-3 rounded-[1.5rem] shadow-2xl z-30 overflow-hidden divide-y divide-gray-50">
                  {locationResults.map((loc, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="w-full text-left px-6 py-5 hover:bg-teal-50 border-b border-gray-50 last:border-0"
                      onClick={() => handleLocationSelect(loc)}
                    >
                      {loc.display_name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>

          {shareType === 'note' && (
            <>
              <section className="space-y-4">
                <div className="flex justify-between items-baseline">
                  <div>
                    <label htmlFor="promptA" className="block text-[#1e3a34] font-black text-xl italic">Leave a note</label>
                    <p className="mt-1 text-sm font-medium leading-relaxed text-[#1e3a34]/65">Share something that helped, offer encouragement, or write what you wish someone had told you.</p>
                  </div>
                  <span className="text-xs text-gray-400 font-bold uppercase tracking-widest">
                    {formData.promptA.trim().split(/\s+/).filter(Boolean).length}/500 words
                  </span>
                </div>
                <textarea
                  id="promptA"
                  required
                  className={`w-full p-8 bg-gray-50 border-2 ${formData.promptA.trim().split(/\s+/).filter(Boolean).length > 500 ? 'border-red-400' : 'border-transparent focus:border-[#448a7d]/30'} rounded-[2rem] focus:bg-white focus:outline-none min-h-[160px] md:min-h-[220px] max-[400px]:min-h-[120px] text-xl font-medium text-[#1e3a34] max-[400px]:text-base transition-all shadow-inner shadow-gray-200/50`}
                  placeholder="Write your note here..."
                  value={formData.promptA}
                  onChange={(e) => {
                    const val = e.target.value;
                    const count = val.trim().split(/\s+/).filter(Boolean).length;
                    if (count <= 500 || count <= formData.promptA.trim().split(/\s+/).filter(Boolean).length) {
                      setFormData(prev => ({ ...prev, promptA: val }));
                    }
                  }}
                />
              </section>

              <section className="space-y-4">
                <div className="flex items-center gap-3">
                  <input
                    id="anonymous"
                    type="checkbox"
                    checked={formData.anonymous}
                    onChange={(e) => setFormData(prev => ({ ...prev, anonymous: e.target.checked }))}
                    className="h-4 w-4 text-[#448a7d] border-gray-300 rounded"
                  />
                  <label htmlFor="anonymous" className="text-sm text-gray-600">Post anonymously as <span className="font-black">Anonymous</span></label>
                </div>
                <div className="space-y-4">
                  <div className="flex justify-between items-baseline">
                    <label htmlFor="alias" className="block text-[#1e3a34] font-black text-xl italic">Your Alias</label>
                    <span className="text-xs text-gray-400 font-bold uppercase tracking-widest">Optional</span>
                  </div>
                  <input
                    id="alias"
                    type="text"
                    placeholder="Stay anonymous or use a nickname"
                    disabled={formData.anonymous}
                    className="w-full px-8 py-5 bg-gray-50 border-2 border-transparent focus:border-[#448a7d]/30 rounded-[1.5rem] text-lg font-medium text-[#1e3a34] focus:outline-none focus:bg-white transition-all shadow-inner shadow-gray-200/50 disabled:cursor-not-allowed disabled:bg-gray-100"
                    value={formData.alias}
                    onChange={(e) => setFormData(prev => ({ ...prev, alias: e.target.value }))}
                  />
                  <p className="text-sm text-gray-500">If you don't provide an alias, one will be generated.</p>
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex items-baseline justify-between">
                  <div>
                    <p className="text-[#1e3a34] font-black text-xl italic">If you'd like, tag anything that helped</p>
                    <p className="mt-1 text-sm font-medium text-[#1e3a34]/60">These optional tags help others find notes that may feel relevant.</p>
                  </div>
                  <span className="text-xs text-gray-400 font-bold uppercase tracking-widest">Optional</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4">
                  {HELP_OPTIONS.map((option, index) => (
                    <label key={option} htmlFor={`help-${index}`} className={`flex items-center gap-3 rounded-2xl px-5 py-4 cursor-pointer border-2 transition-all ${formData.what_helped.includes(option) ? 'bg-teal-50 border-[#448a7d]/30 shadow-md shadow-teal-900/5' : 'bg-gray-50 border-transparent hover:border-gray-100 hover:bg-white'
                      }`}>
                      <input
                        id={`help-${index}`}
                        type="checkbox"
                        className="sr-only"
                        checked={formData.what_helped.includes(option)}
                        onChange={() => toggleHelpOption(option)}
                      />
                      <div className={`w-5 h-5 rounded border flex items-center justify-center transition-all flex-shrink-0 ${formData.what_helped.includes(option) ? 'bg-[#448a7d] border-[#448a7d]' : 'bg-white border-gray-300'
                        }`}>
                        <svg className={`w-3 h-3 text-white transform transition-transform ${formData.what_helped.includes(option) ? 'scale-100' : 'scale-0'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                      </div>
                      <span className="text-sm text-[#1e3a34] font-semibold">{option}</span>
                    </label>
                  ))}
                </div>
                {formData.what_helped.includes('Other') && (
                  <div className="pt-1">
                    <label htmlFor="otherHelp" className="mb-2 block text-sm font-black text-[#1e3a34]">What else helped?</label>
                    <input
                      id="otherHelp"
                      type="text"
                      maxLength={60}
                      value={formData.otherHelp}
                      onChange={(e) => setFormData(prev => ({ ...prev, otherHelp: e.target.value }))}
                      placeholder="e.g. time outdoors"
                      className="w-full rounded-2xl bg-gray-50 px-5 py-4 font-medium text-[#1e3a34] outline-none transition-colors focus:bg-white focus:ring-2 focus:ring-[#448a7d]"
                    />
                  </div>
                )}
              </section>
            </>
          )}

          {shareType === 'resource' && (
            <>
              <section className="space-y-4">
                <label htmlFor="resourceTitle" className="block text-[#1e3a34] font-black text-xl italic">Title of resource <span className="text-[#e57c6e]">*</span></label>
                <input
                  id="resourceTitle"
                  type="text"
                  required
                  placeholder="e.g. Navigating Family Addiction Guide"
                  className="w-full px-8 py-5 bg-gray-50 border-2 border-transparent focus:border-[#448a7d]/30 rounded-[1.5rem] text-lg font-medium text-[#1e3a34] focus:outline-none focus:bg-white transition-all shadow-inner shadow-gray-200/50"
                  value={formData.resourceTitle}
                  onChange={(e) => setFormData(prev => ({ ...prev, resourceTitle: e.target.value }))}
                />
              </section>

              <section className="space-y-4">
                <div className="flex justify-between items-baseline">
                  <label htmlFor="resourceAuthor" className="block text-[#1e3a34] font-black text-xl italic">Author</label>
                  <span className="text-xs text-gray-400 font-bold uppercase tracking-widest">Optional</span>
                </div>
                <input
                  id="resourceAuthor"
                  type="text"
                  placeholder="e.g. Jane Doe"
                  className="w-full px-8 py-5 bg-gray-50 border-2 border-transparent focus:border-[#448a7d]/30 rounded-[1.5rem] text-lg font-medium text-[#1e3a34] focus:outline-none focus:bg-white transition-all shadow-inner shadow-gray-200/50"
                  value={formData.resourceAuthor}
                  onChange={(e) => setFormData(prev => ({ ...prev, resourceAuthor: e.target.value }))}
                />
              </section>

              <section className="space-y-4">
                <label htmlFor="resourceUrl" className="block text-[#1e3a34] font-black text-xl italic">Link / URL <span className="text-[#e57c6e]">*</span></label>
                <input
                  id="resourceUrl"
                  type="text"
                  inputMode="url"
                  required
                  placeholder="website.com or https://website.com"
                  className="w-full px-8 py-5 bg-gray-50 border-2 border-transparent focus:border-[#448a7d]/30 rounded-[1.5rem] text-lg font-medium text-[#1e3a34] focus:outline-none focus:bg-white transition-all shadow-inner shadow-gray-200/50"
                  value={formData.resourceUrl}
                  onChange={(e) => setFormData(prev => ({ ...prev, resourceUrl: e.target.value }))}
                  onBlur={() => setFormData(prev => ({ ...prev, resourceUrl: normalizeUrlInput(prev.resourceUrl) }))}
                />
              </section>

              <section className="space-y-4">
                <label htmlFor="resourceType" className="block text-[#1e3a34] font-black text-xl italic">Resource Type</label>
                <div className="relative">
                  <select
                    id="resourceType"
                    className="w-full px-8 py-5 bg-gray-50 border-2 border-transparent focus:border-[#448a7d]/30 rounded-[1.5rem] text-lg font-medium text-[#1e3a34] focus:outline-none focus:bg-white transition-all shadow-inner shadow-gray-200/50 appearance-none bg-[url('data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22292.4%22%20height%3D%22292.4%22%3E%3Cpath%20fill%3D%22%231e3a34%22%20d%3D%22M287%2069.4a17.6%2017.6%200%200%200-13-5.4H18.4c-5%200-9.3%201.8-12.9%205.4A17.6%2017.6%200%200%200%200%2082.2c0%205%201.8%209.3%205.4%2012.9l128%20127.9c3.6%203.6%207.8%205.4%2012.8%205.4s9.2-1.8%2012.8-5.4L287%2095c3.5-3.5%205.4-7.8%205.4-12.8%200-5-1.9-9.2-5.5-12.8z%22%2F%3E%3C%2Fsvg%3E')] bg-no-repeat bg-[position:right_2rem_center] bg-[length:0.8rem_auto]"
                    value={formData.resourceType}
                    onChange={(e) => setFormData(prev => ({ ...prev, resourceType: e.target.value as ResourceType }))}
                  >
                    <option value={ResourceType.WEBSITE}>Website</option>
                    <option value={ResourceType.VIDEO}>Video</option>
                    <option value={ResourceType.PUBLICATION}>Publication</option>
                    <option value={ResourceType.TOOL}>Tool</option>
                    <option value={ResourceType.BOOK}>Book</option>
                    <option value={ResourceType.PODCAST}>Podcast</option>
                    <option value={ResourceType.SONG}>Song</option>
                    <option value={ResourceType.SOCIAL_MEDIA}>Social Media Channel</option>
                    <option value={ResourceType.MEME}>Meme / Image</option>
                  </select>
                </div>
              </section>

              {imageFieldRelevant && (
                <section className="space-y-4">
                  <div className="flex items-center gap-2">
                    <label htmlFor="resourceImageUrl" className="block text-[#1e3a34] font-black text-xl italic">
                      Photo {imageRequired ? <span className="text-[#e57c6e]">*</span> : null}
                    </label>
                    {!imageRequired && (
                      <span className="text-xs text-gray-400 font-bold uppercase tracking-widest">Optional</span>
                    )}
                    <InfoPopover label="How to get an image link">
                      <p className="font-black uppercase tracking-widest text-[9px] text-[#7ec8ba] mb-1.5">
                        Getting a photo link
                      </p>
                      Upload your photo somewhere like Google Photos or Imgur, open it, then copy the{' '}
                      <span className="font-bold text-white">shareable image link</span> instead of the page link and paste it below.
                    </InfoPopover>
                  </div>
                  <input
                    id="resourceImageUrl"
                    type="url"
                    required={imageRequired}
                    placeholder="Paste an image link..."
                    className="w-full px-8 py-5 bg-gray-50 border-2 border-transparent focus:border-[#448a7d]/30 rounded-[1.5rem] text-lg font-medium text-[#1e3a34] focus:outline-none focus:bg-white transition-all shadow-inner shadow-gray-200/50"
                    value={formData.resourceImageUrl}
                    onChange={(e) => setFormData(prev => ({ ...prev, resourceImageUrl: e.target.value }))}
                  />
                </section>
              )}

              <section className="space-y-4">
                <div className="flex justify-between items-baseline">
                  <label htmlFor="resourceDescription" className="block text-[#1e3a34] font-black text-xl italic">
                    What you liked about it
                  </label>
                  <span className="text-xs text-gray-400 font-bold uppercase tracking-widest">
                    {formData.resourceDescription.trim().split(/\s+/).filter(Boolean).length}/500 words
                  </span>
                </div>
                <p className="text-sm text-gray-500 mb-2">Note: Your comments will be displayed publicly alongside the resource if approved.</p>
                <div className="relative">
                  <textarea
                    id="resourceDescription"
                    placeholder="Why is this resource helpful?"
                    className={`w-full p-8 bg-gray-50 border-2 ${formData.resourceDescription.trim().split(/\s+/).filter(Boolean).length > 500 ? 'border-red-400' : 'border-transparent focus:border-[#448a7d]/30'} rounded-[2rem] focus:bg-white focus:outline-none min-h-[140px] text-lg font-medium text-[#1e3a34] transition-all shadow-inner shadow-gray-200/50`}
                    value={formData.resourceDescription}
                    onChange={(e) => {
                      const val = e.target.value;
                      const count = val.trim().split(/\s+/).filter(Boolean).length;
                      if (count <= 500 || count <= formData.resourceDescription.trim().split(/\s+/).filter(Boolean).length) {
                        setFormData(prev => ({ ...prev, resourceDescription: val }));
                      }
                    }}
                  />
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex justify-between items-baseline">
                  <label htmlFor="resourceAlias" className="block text-[#1e3a34] font-black text-xl italic">Your Alias</label>
                  <span className="text-xs text-gray-400 font-bold uppercase tracking-widest">Optional</span>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    id="resourceAnonymous"
                    type="checkbox"
                    checked={formData.resourceAnonymous}
                    onChange={(e) => setFormData(prev => ({ ...prev, resourceAnonymous: e.target.checked }))}
                    className="h-4 w-4 text-[#448a7d] border-gray-300 rounded"
                  />
                  <label htmlFor="resourceAnonymous" className="text-sm text-gray-600">Post anonymously as <span className="font-black">Anonymous</span></label>
                </div>
                <input
                  id="resourceAlias"
                  type="text"
                  placeholder="Stay anonymous, or provide a nickname"
                  disabled={formData.resourceAnonymous}
                  className="w-full px-8 py-5 bg-gray-50 border-2 border-transparent focus:border-[#448a7d]/30 rounded-[1.5rem] text-lg font-medium text-[#1e3a34] focus:outline-none focus:bg-white transition-all shadow-inner shadow-gray-200/50 disabled:cursor-not-allowed disabled:bg-gray-100"
                  value={formData.resourceAlias}
                  onChange={(e) => setFormData(prev => ({ ...prev, resourceAlias: e.target.value }))}
                />
                <p className="text-sm text-gray-500">We do not collect email addresses for recommendations.</p>
              </section>
            </>
          )}

          <section
            aria-labelledby="community-guidelines-title"
            className="space-y-4 p-6 md:p-8 bg-gray-50/50 border border-gray-100/50 rounded-[2rem]"
          >
            <div>
              <h3 id="community-guidelines-title" className="text-[#1e3a34] font-black italic text-lg">Community Guidelines</h3>
              <p className="text-sm text-gray-500 mt-1">Help us keep this map a safe space for everyone.</p>
            </div>
            <ul className="space-y-3 text-sm">
              <li className="flex items-start gap-3">
                <span className="mt-1.5 w-2 h-2 rounded-full bg-[#448a7d] flex-shrink-0" aria-hidden="true" />
                <span><span className="font-bold text-[#1e3a34]">No identifying details.</span> <span className="text-gray-500">Please leave out names, specific addresses, or contact info.</span></span>
              </li>
              <li className="flex items-start gap-3">
                <span className="mt-1.5 w-2 h-2 rounded-full bg-[#448a7d] flex-shrink-0" aria-hidden="true" />
                <span><span className="font-bold text-[#1e3a34]">Submissions are reviewed.</span> <span className="text-gray-500">Our team checks every entry before it appears.</span></span>
              </li>
              <li className="flex items-start gap-3">
                <span className="mt-1.5 w-2 h-2 rounded-full bg-[#448a7d] flex-shrink-0" aria-hidden="true" />
                <span><span className="font-bold text-[#1e3a34]">We do not collect your information.</span> <span className="text-gray-500">You can share anonymously.</span></span>
              </li>
            </ul>
          </section>

          {errorMessage && (
            <div className="bg-red-50 text-red-600 p-4 rounded-[1.5rem] font-medium animate-reveal">
              {errorMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || !isFormValid()}
            className={`w-full py-6 md:py-8 rounded-[2rem] font-black text-xl md:text-2xl transition-all shadow-xl active:scale-[0.98] flex items-center justify-center gap-3 ${!isFormValid() ? 'bg-gray-100 text-gray-300 shadow-none' : 'bg-[#1e3a34] text-white hover:bg-[#2d5a52] hover:shadow-2xl hover:-translate-y-1'
              }`}
          >
            {isSubmitting ? (
              <>
                <span className="w-5 h-5 rounded-full border-[2.5px] border-white/30 border-t-white animate-spin flex-shrink-0" />
                Sending...
              </>
            ) : (
              `Share your ${shareType === 'note' ? 'Note' : 'Resource'}`
            )}
          </button>
        </form>
      </div>
    </div>
  );
};

export default ShareView;
