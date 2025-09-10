// src/components/SearchBox.jsx
import React, { useEffect, useRef, useState } from "react";
import { useMap } from "@vis.gl/react-google-maps";

export default function SearchBox({
  placeholder = "Rechercher un lieu…",
  onPlaceSelected,          // function({lat,lng, address, placeId})
  biasToViewport = true,    // utilise bounds de la carte
  style = {},
  className = ""
}) {
  const inputRef = useRef(null);
  const map = useMap();
  const [isFocused, setIsFocused] = useState(false);
  const [hasValue, setHasValue] = useState(false);

  useEffect(() => {
    if (!window.google?.maps?.places || !inputRef.current) return;

    const options = {};
    if (biasToViewport && map) {
      options.bounds = map.getBounds?.() || undefined;
      options.strictBounds = false;
    }

    const ac = new window.google.maps.places.Autocomplete(inputRef.current, {
      fields: ["geometry", "formatted_address", "place_id", "name"],
      ...options
    });

    const listener = ac.addListener("place_changed", () => {
      const place = ac.getPlace();
      if (!place?.geometry?.location) return;

      const lat = place.geometry.location.lat();
      const lng = place.geometry.location.lng();

      // centre la carte
      if (map) {
        map.setCenter({ lat, lng });
        map.setZoom(15);
      }

      onPlaceSelected?.({
        lat, lng,
        address: place.formatted_address || place.name || "",
        placeId: place.place_id || ""
      });

      setHasValue(true);
    });

    return () => listener?.remove?.();
  }, [map, biasToViewport]);

  const handleInputChange = (e) => {
    setHasValue(e.target.value.length > 0);
  };

  const clearInput = () => {
    if (inputRef.current) {
      inputRef.current.value = '';
      setHasValue(false);
      inputRef.current.focus();
    }
  };

  return (
    <div className={`search-box-container ${className}`} style={style}>
      <div className={`search-box-wrapper ${isFocused ? 'focused' : ''} ${hasValue ? 'has-value' : ''}`}>
        <div className="search-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
        </div>
        
        <input
          ref={inputRef}
          type="text"
          placeholder={placeholder}
          className="search-input"
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onChange={handleInputChange}
        />
        
        {hasValue && (
          <button 
            type="button" 
            className="clear-button"
            onClick={clearInput}
            aria-label="Effacer la recherche"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>

      <style>{`
        .search-box-container {
          position: relative;
          display: inline-block;
          
        }

        .search-box-wrapper {
          position: relative;
          display: flex;
          align-items: center;
          background: #ffffff;
          border: 2px solid #e2e8f0;
          border-radius: 12px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
          transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
          overflow: hidden;
          
        }

        .search-box-wrapper:hover {
          border-color: #cbd5e1;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
        }

        .search-box-wrapper.focused {
          border-color: #3b82f6;
          box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1), 0 4px 16px rgba(0, 0, 0, 0.15);
          transform: translateY(-1px);
        }

        .search-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          padding-left: 16px;
          color: #6b7280;
          transition: color 0.2s ease;
        }

        .search-box-wrapper.focused .search-icon {
          color: #3b82f6;
        }

        .search-input {
          flex: 1;
          height: 48px;
          padding: 0 16px;
          border: none;
          outline: none;
          background: transparent;
          font-size: 16px;
          font-weight: 400;
          color: #1f2937;
          line-height: 1.5;
        }

        .search-input::placeholder {
          color: #9ca3af;
          transition: color 0.2s ease;
        }

        .search-box-wrapper.focused .search-input::placeholder {
          color: #d1d5db;
        }

        .clear-button {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          margin-right: 8px;
          background: #f3f4f6;
          border: none;
          border-radius: 6px;
          color: #6b7280;
          cursor: pointer;
          transition: all 0.2s ease;
          opacity: 0;
          transform: scale(0.8);
          animation: fadeIn 0.2s ease forwards;
        }

        .search-box-wrapper.has-value .clear-button {
          opacity: 1;
          transform: scale(1);
        }

        .clear-button:hover {
          background: #e5e7eb;
          color: #374151;
        }

        .clear-button:active {
          transform: scale(0.95);
        }

        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: scale(0.8);
          }
          to {
            opacity: 1;
            transform: scale(1);
          }
        }

        /* Animation de pulsation pour indiquer l'interactivité */
        .search-box-wrapper::before {
          content: '';
          position: absolute;
          top: 2px;
          left: -2px;
          right: -2px;
          bottom: -2px;
          background: linear-gradient(45deg, #3b82f6, #8b5cf6, #ef4444, #f59e0b);
          border-radius: 14px;
          opacity: 0;
          z-index: -1;
          transition: opacity 0.3s ease;
        }

        .search-box-wrapper.focused::before {
          opacity: 0.1;
          animation: gradientShift 3s ease infinite;
        }

        @keyframes gradientShift {
          0%, 100% {
            background: linear-gradient(45deg, #3b82f6, #8b5cf6, #ef4444, #f59e0b);
          }
          25% {
            background: linear-gradient(45deg, #8b5cf6, #ef4444, #f59e0b, #3b82f6);
          }
          50% {
            background: linear-gradient(45deg, #ef4444, #f59e0b, #3b82f6, #8b5cf6);
          }
          75% {
            background: linear-gradient(45deg, #f59e0b, #3b82f6, #8b5cf6, #ef4444);
          }
        }

        /* Maintenir le thème clair même en mode sombre */
        @media (prefers-color-scheme: dark) {
          .search-box-wrapper {
            background: #ffffff;
            border-color: #e2e8f0;
          }

          .search-box-wrapper:hover {
            border-color: #cbd5e1;
          }

          .search-box-wrapper.focused {
            border-color: #3b82f6;
          }

          .search-input {
            color: #1f2937;
          }

          .search-input::placeholder {
            color: #9ca3af;
          }

          .clear-button {
            background: #f3f4f6;
            color: #6b7280;
          }

          .clear-button:hover {
            background: #e5e7eb;
            color: #374151;
          }
        }

        /* Responsive */
        @media (max-width: 640px) {
          .search-box-wrapper {
            min-width: 280px;
          }
          
          .search-input {
            font-size: 16px; /* Évite le zoom sur iOS */
          }
        }
      `}</style>
    </div>
  );
}