// src/App.jsx
import React from "react";
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from "react-router-dom";
import { APIProvider } from "@vis.gl/react-google-maps";

import SelectorPaysageWeb from "./components/SelectorPaysageWeb"; // ← ton fichier EXISTANT (inchangé)
import SelectorRouteWeb from "./components/SelectorRouteWeb";     // ← le nouveau composant

export default function App() {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY; // mets ta clé dans .env

  return (
    <APIProvider apiKey={apiKey} libraries={["places"]}>
      <Router>
        {/* Header simple */}
        <header style={{
          background: "white",
          borderBottom: "1px solid #e1e5e9",
          padding: "16px 24px"
        }}>
          <div style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            maxWidth: "1200px",
            margin: "0 auto"
          }}>
            {/* Logo/Titre */}
            <h1 style={{
              color: "#333",
              fontSize: "20px",
              fontWeight: "600",
              margin: 0,
              fontFamily:"roboto"
            }}>
              Track generator
            </h1>

            {/* Navigation */}
            <nav style={{
              display: "flex",
              gap: "24px"
            }}>
              <NavLink 
                to="/paysage" 
                style={({ isActive }) => ({
                  color: isActive ? "#2563eb" : "#666",
                  textDecoration: "none",
                  fontWeight: isActive ? "600" : "500",
                  fontSize: "14px",
                  borderBottom: isActive ? "2px solid #2563eb" : "2px solid transparent",
                  paddingBottom: "4px",
                  transition: "all 0.2s ease"
                })}
              >
                Sélection paysage
              </NavLink>
              
              <NavLink 
                to="/route" 
                style={({ isActive }) => ({
                  color: isActive ? "#2563eb" : "#666",
                  textDecoration: "none",
                  fontWeight: isActive ? "600" : "500",
                  fontSize: "14px",
                  borderBottom: isActive ? "2px solid #2563eb" : "2px solid transparent",
                  paddingBottom: "4px",
                  transition: "all 0.2s ease"
                })}
              >
                Sélection route
              </NavLink>
            </nav>
          </div>
        </header>

        {/* Contenu principal */}
        <main>
          <Routes>
            <Route path="/" element={<Navigate to="/paysage" replace />} />
            <Route path="/paysage" element={<SelectorPaysageWeb />} />
            <Route path="/route" element={<SelectorRouteWeb />} />
            <Route path="*" element={
              <div style={{ 
                padding: "48px 24px", 
                textAlign: "center",
                color: "#666"
              }}>
                <h2>Page introuvable</h2>
                <p>La page que vous recherchez n'existe pas.</p>
              </div>
            } />
          </Routes>
        </main>
      </Router>
    </APIProvider>
  );
}