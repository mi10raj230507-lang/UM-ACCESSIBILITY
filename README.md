# UmSight 🦯
### Your Accessible Companion at Universiti Malaya

UmSight is an accessibility-focused mobile application designed to help people with visual impairment navigate Universiti Malaya (UM) more independently.

By combining campus-specific pedestrian mapping, GPS-based walking navigation, voice interaction and AI-powered scene description, UmSight provides audio assistance to support a more accessible and inclusive campus experience.

> **Disclaimer:** UmSight is an assistive prototype, not a replacement for white canes, guide dogs or other mobility aids. GPS routes and AI-generated descriptions may be inaccurate or incomplete. Users should remain aware of their surroundings.

---

## ✨ Features

### 1. Campus-Specific Walking Navigation
- Search for destinations around Universiti Malaya.
- Get walking routes based on pedestrian paths mapped by the team.
- Calculate the shortest available distance within the mapped pedestrian network.
- Where applicable, consider nearby tactile paving and traffic-light crossings.

### 2. Tactile Paving Information
- View available tactile paving locations on the campus map.
- Access additional information that may support route planning.

### 3. Voice Assistant
- Search for destinations using voice commands.
- Request AI scene descriptions.
- Repeat navigation instructions.
- Stop ongoing speech.

### 4. AI-Powered Scene Description
- Capture images using the mobile camera.
- AI analyses captured images and generates short descriptions of the surroundings.
- Convert descriptions into spoken output to provide additional environmental context.

*AI descriptions may not identify every detail or hazard.*

### 5. Off-Route Detection
- Monitor the user's current GPS location.
- Compare the current location with the planned route.
- Notify users when they move significantly away from their planned route.

### 6. Campus Map and Walking Paths
Explore mapped campus locations, including:
- Faculties
- Residential colleges
- Libraries
- Cafeterias
- Other campus facilities
- Pedestrian walking paths

### 7. Navigation Map Recentering
Recenter the map around the user's current location during navigation.

---

## 🛠️ Technologies Used

| Technology | Purpose |
|---|---|
| React Native | Mobile application development |
| Expo | Development framework |
| TypeScript | Application logic |
| MapLibre | Interactive campus map |
| GPS & Location Services | Location tracking |
| Supabase | Backend and data integration |
| Expo Speech | Text-to-speech |
| Speech Recognition | Voice command input |
| Gemini AI | AI-powered scene description |

**Development Platform:** ILMUcode was used throughout the development process to assist with coding, refining and integrating the application.

---

## 🎯 Target Users

**Primary Users**
- Blind individuals
- People with low vision
- Students and visitors with visual impairment at Universiti Malaya

**Secondary Users**
- Students unfamiliar with the UM campus
- University visitors
- University staff

---

## 🚀 Getting Started

### Prerequisites
- Node.js and npm
- Expo development environment
- Android or iOS device, or an emulator

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/mi10raj230507-lang/UM-ACCESSIBILITY.git
   ```

2. Navigate to the project folder:

   ```bash
   cd UM-ACCESSIBILITY
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

4. Configure the required environment variables and service credentials for the application.

5. Start the Expo development server:

   ```bash
   npx expo start
   ```

6. Open the application using Expo Go or a compatible development environment.

---

## 🌍 Project Impact

UmSight aims to:
- Support more independent campus navigation for people with visual impairment.
- Improve access to campus pedestrian routes and facility information.
- Provide additional environmental context through AI-generated audio descriptions.
- Promote a more inclusive university environment.

The concept also has potential to be adapted for other university campuses.

---

## 👥 Project Development

Developed as part of **ILMUcode: Jom Bina**, a build challenge focused on creating useful technology to solve real-world problems.

The team gathered feedback from a real potential user with total blindness to better understand everyday navigation challenges and review the application from a user's perspective.

---

## ⚠️ Limitations

- GPS accuracy may vary depending on environmental conditions.
- Campus map coverage depends on the data collected by the team.
- Tactile paving and crossing information may be incomplete.
- AI-generated scene descriptions may be inaccurate or omit important details.
- Further real-world testing with visually impaired users is needed.

---

**UmSight — Your Accessible Companion at Universiti Malaya.** 💙
