import { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, TileLayer, Marker, Popup, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "./App.css";

function FlyTo({ position }) {
  const map = useMap();

  useEffect(() => {
    if (position) {
      map.flyTo(position, 14, { duration: 1.5 });
    }
  }, [position, map]);

  return null;
}

const CATEGORIES = [
  { id: "all", label: "All places", icon: "◎" },
  { id: "restaurant", label: "Restaurants", icon: "🍽" },
  { id: "cafe", label: "Cafes", icon: "☕" },
  { id: "fast_food", label: "Fast food", icon: "🍔" },
  { id: "pharmacy", label: "Pharmacies", icon: "✚" },
  { id: "hospital", label: "Hospitals", icon: "＋" },
  { id: "supermarket", label: "Groceries", icon: "🛒" },
  { id: "park", label: "Parks", icon: "🌳" },
];

function distanceInKm(origin, destination) {
  const [lat1, lon1] = origin;
  const [lat2, lon2] = destination;
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const earthRadius = 6371;
  const latitudeDistance = toRadians(lat2 - lat1);
  const longitudeDistance = toRadians(lon2 - lon1);
  const a =
    Math.sin(latitudeDistance / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(longitudeDistance / 2) ** 2;

  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function friendlyType(type) {
  if (!type) return "Place";
  return type
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export default function App() {
  const [userPos, setUserPos] = useState(null);
  const [places, setPlaces] = useState([]);
  const [activePlace, setActivePlace] = useState(null);
  const [locationQuery, setLocationQuery] = useState("");
  const [placeQuery, setPlaceQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [dark, setDark] = useState(
    () => localStorage.getItem("nearby-theme") === "dark"
  );
  const [loadingLocation, setLoadingLocation] = useState(true);
  const [loadingPlaces, setLoadingPlaces] = useState(false);
  const [locationStatus, setLocationStatus] = useState("Finding your location...");
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [retryKind, setRetryKind] = useState("places");
  const manualLocationSelected = useRef(false);

  useEffect(() => {
    document.body.className = dark ? "dark" : "";
    localStorage.setItem("nearby-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    if (!navigator.geolocation) {
      setUserPos([30.7333, 76.7794]);
      setLocationStatus("Using Chandigarh");
      setLoadingLocation(false);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (manualLocationSelected.current) return;
        setUserPos([pos.coords.latitude, pos.coords.longitude]);
        setLocationStatus("Your location");
        setLoadingLocation(false);
      },
      () => {
        if (manualLocationSelected.current) return;
        setUserPos([30.7333, 76.7794]);
        setLocationStatus("Using Chandigarh — search a location or enable location");
        setLoadingLocation(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 300000 }
    );
  }, []);

  useEffect(() => {
    if (!userPos) return;

    const controller = new AbortController();
    let ignore = false;
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    const categoryFilter =
      category === "all"
        ? '[amenity]'
        : `[amenity="${category}"]`;
    const query = `[out:json][timeout:10];(nwr${categoryFilter}(around:3000,${userPos[0]},${userPos[1]}););out center 60;`;

    setLoadingPlaces(true);
    setError("");
    fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: query,
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error("The place service is unavailable");
        return response.json();
      })
      .then((data) => {
        const mapped = (data.elements || [])
          .map((place) => {
            const latitude = place.lat ?? place.center?.lat;
            const longitude = place.lon ?? place.center?.lon;
            if (!latitude || !longitude) return null;

            return {
              id: String(place.id),
              name: place.tags?.name || place.tags?.["name:en"] || "Unnamed place",
              type: place.tags?.amenity || category,
              coords: [latitude, longitude],
              address: [
                place.tags?.["addr:housename"],
                place.tags?.["addr:housenumber"],
                place.tags?.["addr:street"],
              ].filter(Boolean).join(" "),
              distance: distanceInKm(userPos, [latitude, longitude]),
            };
          })
          .filter(Boolean)
          .sort((a, b) => a.distance - b.distance);

        setPlaces(mapped);
      })
      .catch((requestError) => {
        if (requestError.name !== "AbortError") {
          setRetryKind("places");
          setError("We couldn't load nearby places. Check your connection and try again.");
        }
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (!ignore) setLoadingPlaces(false);
      });

    return () => {
      ignore = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [userPos, category, retryCount]);

  const filteredPlaces = useMemo(() => {
    const normalizedQuery = placeQuery.trim().toLowerCase();
    if (!normalizedQuery) return places;
    return places.filter((place) =>
      `${place.name} ${place.type} ${place.address}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
  }, [placeQuery, places]);

  const handleLocationSearch = async (event) => {
    event.preventDefault();
    const query = locationQuery.trim();
    if (!query) return;
    manualLocationSelected.current = true;
    await searchLocation(query);
  };

  const searchLocation = async (query) => {
    setLoadingLocation(true);
    setError("");
    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`
      );
      if (!response.ok) throw new Error("Location search failed");
      const results = await response.json();
      if (!results.length) {
        setRetryKind("location");
        setError("No location found. Try a city, postcode, or full address.");
        return;
      }

      setUserPos([parseFloat(results[0].lat), parseFloat(results[0].lon)]);
      setLocationStatus(results[0].display_name);
      setLocationQuery("");
    } catch {
      setRetryKind("location");
      setError("Location search failed. Check your connection and try again.");
    } finally {
      setLoadingLocation(false);
    }
  };

  const retry = () => {
    if (retryKind === "location") {
      searchLocation(locationQuery.trim());
      return;
    }
    setRetryCount((count) => count + 1);
  };

  const selectPlace = (place) => setActivePlace(place.id);

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">N</div>
          <div>
            <h1>Nearby</h1>
            <p>Discover places around you</p>
          </div>
        </div>
        <button
          className="theme-toggle"
          type="button"
          onClick={() => setDark((current) => !current)}
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
        >
          <span aria-hidden="true">{dark ? "☀" : "☾"}</span>
        </button>
      </header>

      <main>
        <section className="search-panel" aria-label="Search nearby places">
          <form className="location-search" onSubmit={handleLocationSearch}>
            <label htmlFor="location">Location</label>
            <div className="location-row">
              <span className="pin" aria-hidden="true">⌖</span>
              <input
                id="location"
                value={locationQuery}
                onChange={(event) => setLocationQuery(event.target.value)}
                placeholder="Search city or address"
                aria-describedby="location-status"
              />
              <button type="submit" disabled={loadingLocation}>
                <span className="search-label">{loadingLocation ? "Searching…" : "Search"}</span>
                <span className="mobile-search-arrow" aria-hidden="true">→</span>
              </button>
            </div>
            <p id="location-status" className="location-status">{locationStatus}</p>
          </form>

          <div className="place-search">
            <label htmlFor="place-query">Search results</label>
            <input
              id="place-query"
              value={placeQuery}
              onChange={(event) => setPlaceQuery(event.target.value)}
              placeholder="Search places"
            />
          </div>
        </section>

        <nav className="categories" aria-label="Place categories">
          {CATEGORIES.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`category ${category === item.id ? "active" : ""}`}
              onClick={() => setCategory(item.id)}
              aria-pressed={category === item.id}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        {error && (
          <div className="notice" role="alert">
            <span>{error}</span>
            <button type="button" onClick={retry}>
              Try again
            </button>
          </div>
        )}

        <div className="content-layout">
          <section className="map-column" aria-label="Map">
            {userPos ? (
              <MapContainer center={userPos} zoom={14} className="map">
                <FlyTo position={userPos} />
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                {filteredPlaces.map((place) => (
                  <Marker
                    key={place.id}
                    position={place.coords}
                    eventHandlers={{ click: () => selectPlace(place) }}
                  >
                    <Popup>
                      <strong>{place.name}</strong>
                      <br />
                      {friendlyType(place.type)}
                    </Popup>
                  </Marker>
                ))}
              </MapContainer>
            ) : (
              <div className="map-placeholder">Finding your location…</div>
            )}
          </section>

          <section className="places-column" aria-live="polite">
            <div className="results-heading">
              <div>
                <p className="eyebrow">Nearby</p>
                <h2>{CATEGORIES.find((item) => item.id === category)?.label}</h2>
              </div>
              <span>{filteredPlaces.length} found</span>
            </div>

            {loadingPlaces ? (
              <div className="loading-list">
                {[1, 2, 3].map((item) => (
                  <div className="skeleton" key={item} />
                ))}
              </div>
            ) : filteredPlaces.length ? (
              <div className="place-list">
                {filteredPlaces.map((place) => (
                  <article
                    key={place.id}
                    className={`place-card ${activePlace === place.id ? "active" : ""}`}
                    onMouseEnter={() => selectPlace(place)}
                    onClick={() => selectPlace(place)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        selectPlace(place);
                      }
                    }}
                  >
                    <div className="place-icon" aria-hidden="true">
                      {CATEGORIES.find((item) => item.id === place.type)?.icon || "●"}
                    </div>
                    <div className="place-details">
                      <h3>{place.name}</h3>
                      <p>{place.address || friendlyType(place.type)}</p>
                      <span>{place.distance < 1
                        ? `${Math.round(place.distance * 1000)} m away`
                        : `${place.distance.toFixed(1)} km away`}</span>
                    </div>
                    <a
                      className="directions"
                      href={`https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${userPos ? `${userPos[0]},${userPos[1]}` : ""};${place.coords[0]},${place.coords[1]}`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Directions to ${place.name}`}
                      onClick={(event) => event.stopPropagation()}
                    >
                      →
                    </a>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <span aria-hidden="true">⌕</span>
                <h3>No places found</h3>
                <p>Try another category or search a different location.</p>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
