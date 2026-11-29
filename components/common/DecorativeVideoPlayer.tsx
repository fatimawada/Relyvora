'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

export interface DecorativeVideoPlayerProps {
  videoSrc: string;
  posterSrc: string;
  fallbackImageSrc?: string;
  altText: string;
  captionText?: string;
  disclosureText?: string;
  aspectClassName?: string;
  containerClassName?: string;
  lazyLoad?: boolean;
  loop?: boolean;
  testId?: string;
}

/**
 * Accessible decorative video component for Relyvora corporate visuals:
 * - Autoplays only when muted and inline (`muted`, `playsInline`).
 * - Respects `prefers-reduced-motion: reduce` by displaying the static poster/fallback without downloading or autoplaying the video.
 * - Lazy-loads below-the-fold videos via IntersectionObserver so multiple videos never download simultaneously during initial page load.
 * - Pauses playback automatically when scrolled outside the viewport.
 * - Provides an accessible keyboard-operable Pause / Play toggle button.
 * - No native browser video controls.
 */
export function DecorativeVideoPlayer({
  videoSrc,
  posterSrc,
  fallbackImageSrc,
  altText,
  captionText,
  disclosureText,
  aspectClassName = 'aspect-video',
  containerClassName = '',
  lazyLoad = false,
  loop = true,
  testId = 'decorative-video-player',
}: DecorativeVideoPlayerProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [reducedMotion, setReducedMotion] = useState<boolean>(false);
  const [inViewport, setInViewport] = useState<boolean>(!lazyLoad);
  const [hasLoadedSource, setHasLoadedSource] = useState<boolean>(!lazyLoad);
  const [userPaused, setUserPaused] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [videoError, setVideoError] = useState<boolean>(false);

  // Detect prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(media.matches);
    const onChange = (e: MediaQueryListEvent) => {
      setReducedMotion(e.matches);
      if (e.matches && videoRef.current) {
        videoRef.current.pause();
        setIsPlaying(false);
      }
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  // IntersectionObserver to lazy-load below-the-fold videos and pause when outside viewport
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInViewport(true);
      setHasLoadedSource(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const visible = entry.isIntersecting && entry.intersectionRatio >= 0.2;
          setInViewport(visible);
          if (visible) {
            setHasLoadedSource(true);
          }
        }
      },
      {
        rootMargin: lazyLoad ? '120px 0px' : '0px',
        threshold: [0, 0.2, 0.5],
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [lazyLoad]);

  // Synchronize playback with viewport visibility, user pause state, and reduced motion
  useEffect(() => {
    const video = videoRef.current;
    if (!video || videoError) return;

    if (reducedMotion || userPaused || !inViewport || !hasLoadedSource) {
      if (!video.paused) {
        video.pause();
      }
      setIsPlaying(false);
      return;
    }

    const playPromise = video.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          setIsPlaying(true);
        })
        .catch(() => {
          setIsPlaying(false);
        });
    }
  }, [reducedMotion, userPaused, inViewport, hasLoadedSource, videoError]);

  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!hasLoadedSource) {
      setHasLoadedSource(true);
    }

    if (video.paused || userPaused) {
      setUserPaused(false);
      const p = video.play();
      if (p && typeof p.then === 'function') {
        p.then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
      }
    } else {
      setUserPaused(true);
      video.pause();
      setIsPlaying(false);
    }
  }, [hasLoadedSource, userPaused]);

  const staticFallback = fallbackImageSrc || posterSrc;

  return (
    <figure
      data-testid={testId}
      data-video-src={videoSrc}
      data-poster-src={posterSrc}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
      data-in-viewport={inViewport ? 'true' : 'false'}
      data-playing={isPlaying ? 'true' : 'false'}
      className={`w-full space-y-2.5 ${containerClassName}`}
    >
      <div
        ref={wrapperRef}
        className={`relative w-full ${aspectClassName} rounded-2xl sm:rounded-3xl overflow-hidden border border-border bg-surface shadow-sm`}
      >
        {/* Static fallback image always present underneath to reserve dimensions and prevent CLS */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={staticFallback}
          alt={altText}
          loading={lazyLoad ? 'lazy' : 'eager'}
          fetchPriority={lazyLoad ? 'auto' : 'high'}
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover block"
        />

        {/* Decorative inline muted HTML5 video (omitted if videoError or reducedMotion without manual play) */}
        {!videoError && (!reducedMotion || !userPaused) && (
          <video
            ref={videoRef}
            poster={posterSrc}
            muted
            playsInline
            loop={loop}
            preload={lazyLoad ? 'none' : 'metadata'}
            aria-label={altText}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onError={() => setVideoError(true)}
            className={`relative z-10 w-full h-full object-cover block transition-opacity duration-300 ${
              reducedMotion && !isPlaying ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            {hasLoadedSource && <source src={videoSrc} type="video/mp4" />}
          </video>
        )}

        {/* Accessible Pause / Play toggle button in bottom-right corner */}
        {!videoError && (
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause background video' : 'Play background video'}
            aria-pressed={!isPlaying}
            data-testid={`${testId}-toggle`}
            className="absolute bottom-3.5 right-3.5 z-20 h-9 px-3 rounded-full bg-[#0A1B3D]/85 hover:bg-[#0A1B3D] text-white border border-white/20 backdrop-blur-sm inline-flex items-center gap-1.5 text-xs font-semibold shadow-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5BE3AB]"
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5 text-[#5BE3AB]" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 text-[#5BE3AB]" aria-hidden="true" />
                <span>Play</span>
              </>
            )}
          </button>
        )}
      </div>

      {(captionText || disclosureText) && (
        <figcaption className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-1 text-xs text-muted">
          {captionText && <span>{captionText}</span>}
          {disclosureText && <span className="text-[11px] text-muted/90">{disclosureText}</span>}
        </figcaption>
      )}
    </figure>
  );
}
