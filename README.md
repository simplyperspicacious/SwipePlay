# SwipePlay 🎵

SwipePlay is a premium, Apple-inspired web application that reimagines how you interact with YouTube playlists. Built with a sleek, minimalist aesthetic, it transforms public YouTube playlists into a fluid, Tinder-style swipeable card interface. 

Designed with extreme attention to detail, SwipePlay perfectly merges functionality with high-end UI/UX principles, featuring genuine glassmorphism, responsive ambient backgrounds, and zero letterboxing.

## ✨ Key Features

*   **Tinder-Style Gestures:** Swipe left or right on the info card to effortlessly navigate through playlist videos. On desktop, elegant floating navigation arrows flank the player.
*   **Key-Free Architecture:** Fetches complete playlist data and metadata without requiring a Google Developer API key, utilizing native YouTube IFrame Player `loadPlaylist` mechanics and public Open Graph data.
*   **Apple Human Interface Guidelines:** 
    *   **Ambient Depth:** An animated, multi-colored radial blur sits behind the app to refract real color through the UI's frosted glass.
    *   **True Masking:** Video corners are perfectly clipped using hardware-accelerated CSS masking, preventing ugly square iframes from bleeding out of rounded containers.
    *   **Fluid scaling:** Implements a dynamic CSS `calc()` formula (`max-safe-width`) that guarantees the 16:9 video player perfectly maps strictly to your vertical monitor space without ever cropping.
*   **Persistent Storage:** Playlists, custom names, and video progress are securely saved client-side via `localStorage`.

## 🚀 Getting Started

Because SwipePlay relies on cross-origin `postMessage` communication within the YouTube IFrame API, it must be served over `http://` or `https://` (it will not work properly if opened directly via `file:///`).

### Running Locally

1.  **Clone the repository:**
    ```bash
    git clone https://github.com/simplyperspicacious/SwipePlay.git
    cd SwipePlay
    ```

2.  **Start a local server:**
    If you have Python installed, run:
    ```bash
    python -m http.server 8080
    ```
    Or using Node.js (`npx serve`):
    ```bash
    npx serve
    ```

3.  **Open in your browser:**
    Navigate to `http://localhost:8080` to experience the app.

## 🔒 Security & Privacy

SwipePlay is a **100% Client-Side Web Application** with no backend. 
*   **Zero Privacy Risk:** Your playlists and data are stored locally in your browser sandbox. No data is sent to external proprietary servers.
*   **Zero API Billing Risk:** The architecture requires zero developer keys, making it completely immune to quota exhaustion attacks.
*   **XSS Protection:** All user inputs are strictly sanitized and parsed using safe DOM text injections.

## 🛠 Tech Stack

*   **Structure:** Vanilla HTML5
*   **Styling:** Pure CSS3 (Custom Variables, Flexbox, CSS Grid, Glassmorphism, Advanced Media Queries)
*   **Logic:** Vanilla JavaScript (ES6+ async/await, YouTube IFrame Player API, LocalStorage)

---
*Crafted for an immersive, premium viewing experience.*
