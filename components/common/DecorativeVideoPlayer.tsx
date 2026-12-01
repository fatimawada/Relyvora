'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface DecorativeVideoPlayerProps {
  videoSrc: string;
  posterSrc: string;
  fallbackImageSrc?: string;
  altText: string;
  captionText?: string;
  aspectClassName?: string;
  containerClassName?: string;
  videoClassName?: string;
  lazyLoad?: boolean;
  loop?: boolean;
  testId?: string;
}

/**
 * Ambient cinematic editorial video component for Relyvora corporate visuals:
 * - Visually behaves like animated editorial imagery with ZERO floating play/pause overlays
 *   or hover video-player icons inside the video frame.
 * - Preserves muted autoplay, looping, viewport-based playback, poster images, and dimensions.
 * - Respects `prefers-reduced-motion: reduce` by pausing motion and showing the static poster.
 * - Provides a discreet, keyboard-accessible text toggle outside the video frame (WCAG 2.2.2).
 */
export function DecorativeVideoPlayer({
  videoSrc,
  posterSrc,
  fallbackImageSrc,
  altText,
  captionText,
  aspectClassName = 'aspect-video',
  containerClassName = '',
  videoClassName = 'object-cover object-center',
  lazyLoad = false,
  loop = true,
  testId = 'decorative-video-player',
}: DecorativeVideoPlayerProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [inViewport, setInViewport] = useState<boolean>(!lazyLoad);
  const [shouldLoadVideo, setShouldLoadVideo] = useState<boolean>(!lazyLoad);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(false);
  const [motionOverride, setMotionOverride] = useState<boolean>(false);
  const [userPaused, setUserPaused] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [videoError, setVideoError] = useState<boolean>(false);

  // Detect prefers-reduced-motion and restore explicit user pause preference
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (window.sessionStorage?.getItem('relyvora_pause_ambient_video') === '1') {
        setUserPaused(true);
      }
    } catch {
      // ignore storage errors
    }

    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // IntersectionObserver: start playback when ~25-40% of the video enters viewport, pause when leaving
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInViewport(true);
      setShouldLoadVideo(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.25) {
            setShouldLoadVideo(true);
            setInViewport(true);
          } else if (!entry.isIntersecting || entry.intersectionRatio < 0.1) {
            setInViewport(false);
          }
        }
      },
      {
        rootMargin: lazyLoad ? '160px 0px' : '0px',
        threshold: [0, 0.1, 0.25, 0.4, 0.6],
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [lazyLoad]);

  const effectivePaused = userPaused || (prefersReducedMotion && !motionOverride);

  const attemptPlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || videoError || effectivePaused || !inViewport || !shouldLoadVideo) {
      return;
    }
    video.defaultMuted = true;
    video.muted = true;
    video.playsInline = true;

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
  }, [videoError, effectivePaused, inViewport, shouldLoadVideo]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || videoError) return;

    if (effectivePaused || !inViewport || !shouldLoadVideo) {
      if (!video.paused) {
        video.pause();
      }
      setIsPlaying(false);
      return;
    }

    attemptPlay();
  }, [effectivePaused, inViewport, shouldLoadVideo, videoError, attemptPlay]);

  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;

    if (!shouldLoadVideo) {
      setShouldLoadVideo(true);
    }

    if (!video || video.paused || effectivePaused) {
      setMotionOverride(true);
      setUserPaused(false);
      try {
        window.sessionStorage?.removeItem('relyvora_pause_ambient_video');
      } catch {
        // ignore
      }
      if (video) {
        video.defaultMuted = true;
        video.muted = true;
        const p = video.play();
        if (p && typeof p.then === 'function') {
          p.then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
        }
      }
    } else {
      setUserPaused(true);
      try {
        window.sessionStorage?.setItem('relyvora_pause_ambient_video', '1');
      } catch {
        // ignore
      }
      video.pause();
      setIsPlaying(false);
    }
  }, [shouldLoadVideo, effectivePaused]);

  const staticFallback = fallbackImageSrc || posterSrc;
  const hideVideoForReducedMotion = prefersReducedMotion && !motionOverride && !isPlaying;

  return (
    <figure
      data-testid={testId}
      data-video-src={videoSrc}
      data-poster-src={posterSrc}
      data-in-viewport={inViewport ? 'true' : 'false'}
      data-playing={isPlaying ? 'true' : 'false'}
      className={`w-full space-y-2 ${containerClassName}`}
    >
      {/* Pure editorial frame — zero floating controls or hover icons */}
      <div
        ref={wrapperRef}
        className={`relative w-full ${aspectClassName} rounded-2xl overflow-hidden bg-surface`}
      >
        {/* Static fallback/poster underneath to reserve dimensions and prevent CLS */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={staticFallback}
          alt={altText}
          loading={lazyLoad ? 'lazy' : 'eager'}
          fetchPriority={lazyLoad ? 'auto' : 'high'}
          decoding="async"
          className={`absolute inset-0 w-full h-full ${videoClassName} block`}
        />

        {/* Ambient inline muted HTML5 video (paused and hidden under prefers-reduced-motion until explicitly played) */}
        {!videoError && (
          <video
            ref={videoRef}
            src={shouldLoadVideo ? videoSrc : undefined}
            poster={posterSrc}
            autoPlay={!lazyLoad}
            muted
            playsInline
            loop={loop}
            preload={lazyLoad ? 'metadata' : 'auto'}
            aria-label={altText}
            onLoadedData={attemptPlay}
            onCanPlay={attemptPlay}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onError={() => setVideoError(true)}
            className={`relative z-10 w-full h-full ${videoClassName} block transition-opacity duration-300 pointer-events-none ${
              hideVideoForReducedMotion ? 'opacity-0' : 'opacity-100'
            }`}
          />
        )}
      </div>

      {/* Caption & discreet accessible motion toggle strictly OUTSIDE the video frame */}
      <figcaption className="px-1 flex items-center justify-between gap-4 text-xs text-muted leading-relaxed">
        <span>{captionText || ''}</span>
        {!videoError && (
          <button
            type="button"
            onClick={handleTogglePlay}
            data-testid={`${testId}-toggle`}
            className="shrink-0 text-[11px] font-medium text-muted/75 hover:text-main transition-colors underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-sm cursor-pointer"
          >
            {isPlaying ? 'Pause motion' : 'Play motion'}
          </button>
        )}
      </figcaption>
    </figure>
  );
}
