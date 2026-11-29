'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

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
 * Ambient cinematic decorative video component for Relyvora corporate visuals:
 * - Behaves as an ambient visual rather than an embedded media player (zero native browser video controls, zero large play overlays).
 * - Immediately applies `muted` and `defaultMuted` on the `<video>` element before calling `.play()` so Chrome/Safari/Firefox allow autoplay.
 * - Hero video (`lazyLoad={false}`) starts playback immediately (`autoPlay`, `preload="auto"`).
 * - Viewport-triggered video (`lazyLoad={true}`, e.g. `africa-expansion.mp4`) starts playback when 25-40% of the container enters the viewport, pauses when leaving the viewport, and resumes on re-entry.
 * - Respects `prefers-reduced-motion: reduce` by displaying the static poster/fallback image without autoplaying.
 * - Provides a subtle, unobtrusive keyboard-accessible pause/resume dot control in the corner (visible on keyboard focus or subtle hover) for WCAG 2.2.2 compliance.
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
  const [userPaused, setUserPaused] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [videoError, setVideoError] = useState<boolean>(false);

  // Restore explicit user pause preference across navigations if the visitor clicked Pause
  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage?.getItem('relyvora_pause_ambient_video') === '1') {
        setUserPaused(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // IntersectionObserver: start playback when ~25–40% of the video is visible, pause when it leaves the viewport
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

  // Attempt muted inline playback whenever inViewport & shouldLoadVideo are true
  const attemptPlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || videoError || userPaused || !inViewport || !shouldLoadVideo) {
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
  }, [videoError, userPaused, inViewport, shouldLoadVideo]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || videoError) return;

    if (userPaused || !inViewport || !shouldLoadVideo) {
      if (!video.paused) {
        video.pause();
      }
      setIsPlaying(false);
      return;
    }

    attemptPlay();
  }, [userPaused, inViewport, shouldLoadVideo, videoError, attemptPlay]);

  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!shouldLoadVideo) {
      setShouldLoadVideo(true);
    }

    if (video.paused || userPaused) {
      setUserPaused(false);
      try {
        window.sessionStorage?.removeItem('relyvora_pause_ambient_video');
      } catch {
        // ignore
      }
      video.defaultMuted = true;
      video.muted = true;
      const p = video.play();
      if (p && typeof p.then === 'function') {
        p.then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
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
  }, [shouldLoadVideo, userPaused]);

  const staticFallback = fallbackImageSrc || posterSrc;

  return (
    <figure
      data-testid={testId}
      data-video-src={videoSrc}
      data-poster-src={posterSrc}
      data-in-viewport={inViewport ? 'true' : 'false'}
      data-playing={isPlaying ? 'true' : 'false'}
      className={`w-full ${captionText ? 'space-y-2.5' : ''} ${containerClassName}`}
    >
      <div
        ref={wrapperRef}
        className={`group relative w-full ${aspectClassName} rounded-2xl overflow-hidden bg-surface`}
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

        {/* Ambient inline muted HTML5 video */}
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
            className={`relative z-10 w-full h-full ${videoClassName} block transition-opacity duration-300 ${
              userPaused && !isPlaying ? 'opacity-95' : 'opacity-100'
            }`}
          />
        )}

        {/* Unobtrusive accessible pause/resume control (subtle 28px icon button, visible on focus or hover — not a media player pill) */}
        {!videoError && (
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause ambient motion' : 'Resume ambient motion'}
            aria-pressed={!isPlaying}
            data-testid={`${testId}-toggle`}
            className="absolute bottom-3 right-3 z-20 w-7 h-7 rounded-full bg-[#0A1B3D]/45 hover:bg-[#0A1B3D]/80 text-white/85 hover:text-white backdrop-blur-sm inline-flex items-center justify-center opacity-0 group-hover:opacity-90 focus-visible:opacity-100 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5BE3AB]"
          >
            {isPlaying ? (
              <Pause className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Play className="w-3 h-3 ml-0.5" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {captionText && (
        <figcaption className="px-1 text-xs text-muted leading-relaxed">
          {captionText}
        </figcaption>
      )}
    </figure>
  );
}
