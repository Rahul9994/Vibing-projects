---
kind: project
repo: https://github.com/Rahul9994/Robotics-Leaf-Disease-Detection-
created: 2026-08-23
updated: 2026-08-23
featured: 1
art: drone
tags: Webots, TensorFlow, OpenCV
line: A drone that patrols a field and diagnoses tomato leaves in mid-flight.
---
# Drone Crop Disease Detection
A DJI Mavic 2 Pro style quadcopter, simulated in Webots, patrols waypoints using IMU, GPS and gyro feedback. Its onboard camera streams frames into a custom CNN that classifies tomato-leaf disease live, in mid-flight.

It recognises 10 tomato classes, trained on the PlantVillage dataset with TensorFlow and Keras, and OpenCV draws the prediction over the camera view. Built with [[Computer Vision]] and [[Machine Learning]]; the idea is precision agriculture, where nobody has to inspect every plant by hand.
